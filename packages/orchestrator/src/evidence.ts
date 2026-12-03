import { statSync } from "node:fs";
import path from "node:path";
import { TroperoError, type SessionId } from "@tropero/core";
import { AGENT_OUTCOMES, type AgentOutcome, type Attachment, type Ledger, type RequestRow, type ResultRow, type SessionRow } from "@tropero/ledger";
import { chunksOf, formatBytes } from "./format.ts";
import { parseIntent, renderIntent } from "./intent.ts";
import { criterionId, expiredOn, quoteAgentText, renderBranch, renderClaims, truncateMiddle, type CriterionView, type ResultView } from "./messages.ts";
import type { OrchestratorLimits } from "./types.ts";

/** Độ dài tối đa của một dòng khi đọc báo cáo theo trang. */
const EVIDENCE_LINE_CHARS = 4_000;
export const RESULT_REF = /^result:([A-Za-z0-9_-]+)#(\d+)$/;
export const RESULT_REFS = /result:[A-Za-z0-9_-]+#\d+/g;
const INTENT_REF = /^intent:(\d+)$/;

/** Agent kết thúc sạch: tự báo cáo, bị chính chủ dừng, hoặc bị dừng vì cây chạm trần. Chỉ khi đó phiên của nó mới tiếp tục được. */
export const endedCleanly = (result: ResultRow) =>
  AGENT_OUTCOMES.includes(result.status as AgentOutcome) || (result.status === "canceled" && (result.reason === "stopped" || result.reason === "tree_budget_exceeded"));

/**
 * Kết quả của agent như thứ để dẫn chiếu: tên tham chiếu (`result:scout-1#4`), ai được đọc, bản in cho chủ,
 * bản đính kèm vào lời giao của agent khác, và việc đọc bản đầy đủ theo trang.
 */
export class Evidence {
  private readonly ledger: Ledger;
  private readonly limits: OrchestratorLimits;
  private readonly modelChoices: readonly string[];
  private readonly oversees: (callerId: SessionId, treeId: SessionId | null) => boolean;

  /** `oversees`: phiên gọi có giám sát trực tiếp ghế gốc của cây này không; khi đó nó đọc được bằng chứng trong cây (D60). */
  constructor(deps: { ledger: Ledger; limits: OrchestratorLimits; modelChoices: readonly string[]; oversees(callerId: SessionId, treeId: SessionId | null): boolean }) {
    this.ledger = deps.ledger;
    this.limits = deps.limits;
    this.modelChoices = deps.modelChoices;
    this.oversees = deps.oversees;
  }

  /** Việc nên làm khi một tham chiếu không đọc được: ghế giám sát lấy tham chiếu từ `inspect_staff`, phiên khác từ thứ nó nhận. */
  private whereRefsAre(callerId: SessionId, otherwise: string): string {
    const role = this.ledger.getSession(callerId)?.role;
    return role === "manager" || role === "chief" ? "Use a ref exactly as inspect_staff shows it, for a session you supervise." : otherwise;
  }

  /** Ví dụ `result:scout-1#4`: agent viết ra nó và số thứ tự toàn cục, không tái dùng. */
  refOf(result: ResultRow): string {
    return `result:${this.ledger.getSession(result.sessionId)?.handle ?? result.sessionId}#${result.index}`;
  }

  /** Kết quả đứng sau một tham chiếu mà `callerId` được đọc. Không tồn tại và không được đọc trả cùng một lỗi. */
  resolve(callerId: SessionId, ref: string, operation: string): { result: ResultRow; ref: string } {
    const match = RESULT_REF.exec(ref.trim());
    if (!match) {
      throw new TroperoError({ category: "invalid_request", operation, message: `"${ref}" is not a result ref.`, nextAction: 'A result ref looks like "result:scout-1#4".' });
    }
    const result = this.ledger.findResultByIndex(Number(match[2]));
    const readable = result && this.refOf(result) === ref.trim() && (this.ledger.canReadResult(callerId, result.id) || this.oversees(callerId, this.ledger.getSession(result.sessionId)?.treeId ?? null));
    if (!result || !readable) {
      throw new TroperoError({
        category: "target_not_found",
        operation,
        message: `You have no result "${ref}".`,
        nextAction: this.whereRefsAre(callerId, "Use a ref exactly as it appears on a result you received or on an attachment of your task."),
      });
    }
    return { result, ref: ref.trim() };
  }

  /** Lúc phần thân của một kết quả bị bỏ vì hết hạn lưu (D64): nó hết hạn cùng nhiệm vụ đã sinh ra nó. `null`: còn nguyên. */
  expiredAt(result: ResultRow): number | null {
    return this.ledger.getRequest(result.requestId)?.expiredAt ?? null;
  }

  /** Lời khai theo tiêu chí của một kết quả, ghép với nguyên văn tiêu chí trong lời giao. `null`: agent không khai theo tiêu chí. */
  criteriaOf(result: ResultRow, request: RequestRow | null): CriterionView[] | null {
    if (!result.claims) return null;
    const claims = new Map(result.claims.criteria.map((claim) => [claim.id, claim]));
    return (request?.brief?.acceptance ?? []).map((text, index) => {
      const claim = claims.get(criterionId(index));
      return { id: criterionId(index), text, status: claim?.status ?? "not_checked", evidence: claim?.evidence ?? "" };
    });
  }

  view(result: ResultRow): ResultView {
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    return {
      handle: session?.handle ?? result.sessionId,
      definition: session?.definition ?? null,
      model: this.modelChoices.length > 0 ? (session?.provider ?? null) : null,
      title: request?.title ?? "",
      status: result.status,
      body: result.body,
      detail: result.detail,
      reason: result.reason,
      ref: this.refOf(result),
      handoff: this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow)),
      resumable: endedCleanly(result),
      contextTokens: result.contextTokens,
      criteria: this.criteriaOf(result, request),
      gaps: result.claims?.gaps ?? null,
      work: this.workOf(result, request),
    };
  }

  /** Số đo trên nhánh của một kết quả, kèm làn của nhiệm vụ đã sinh ra nó. */
  workOf(result: ResultRow, request: RequestRow | null): ResultView["work"] {
    return result.work ? { ...result.work, lane: request?.brief?.writes ?? null } : null;
  }

  /**
   * Đọc một trang của thứ đứng sau một tham chiếu: báo cáo của một agent kèm lời khai theo tiêu chí, hoặc lời của người
   * đã được chép cho một cây. Đọc được cả khi agent viết ra nó đã bị dọn.
   */
  read(callerId: SessionId, input: { ref: string; offset: number; limit: number }): string {
    const operation = "orchestrator.readEvidence";
    const intent = INTENT_REF.exec(input.ref.trim());
    if (intent) {
      const row = this.ledger.getIntent(Number(intent[1]));
      // Bản ghi lời thuộc về ghế gốc mà người đã nói với: id của ghế đó cũng là id của cây.
      if (!row || !(this.ledger.canReadIntent(callerId, row.id) || this.oversees(callerId, row.sessionId))) {
        throw new TroperoError({
          category: "target_not_found",
          operation,
          message: `You have no "${input.ref}".`,
          nextAction: this.whereRefsAre(callerId, "Use the ref exactly as it appears in the message that assigned your task."),
        });
      }
      const to = this.ledger.getSession(row.sessionId)?.handle ?? "the lead";
      if (row.expiredAt !== null) {
        const latest = this.ledger.latestIntent(row.sessionId);
        const current = latest && latest.id !== row.id && latest.expiredAt === null ? ` The current record of what the user said to ${to} is intent:${latest.id}.` : "";
        return `intent:${row.id}: the user's own messages to ${to}. Their text ${expiredOn(row.expiredAt)}.${current}`;
      }
      const { messages, dropped } = parseIntent(row);
      const older = dropped > 0 ? ` ${dropped} older ${dropped === 1 ? "message was" : "messages were"} not kept.` : "";
      const head = `intent:${row.id}: the user's own messages to ${to}, copied unchanged by tropero.${older}`;
      return this.page(head, renderIntent(messages), input, operation, "End of the user's messages.");
    }
    const { result, ref } = this.resolve(callerId, input.ref, operation);
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    const cause = result.reason ? `, cause ${result.reason}` : "";
    const head = `${ref}: report of ${session?.handle ?? result.sessionId} on "${request?.title ?? ""}", status ${result.status}${cause}${result.detail ? ` (${result.detail})` : ""}.`;
    const handoff = this.ledger.handoffOf(result.requestId).map((id) => this.refOf(this.ledger.getResult(id) as ResultRow));
    const attached = handoff.length > 0 ? `\nResults attached to it: ${handoff.join(", ")}.` : "";
    // Bằng chứng ở đây không cắt: đây là nơi đọc bản đầy đủ.
    // Số đo trên nhánh do tropero viết, nên nó ở lại khi thân báo cáo hết hạn lưu.
    const claims = `${renderBranch(this.workOf(result, request), request?.ownerId === callerId)}${renderClaims(this.criteriaOf(result, request), result.claims?.gaps ?? null, Number.MAX_SAFE_INTEGER)}`;
    if (request && request.expiredAt !== null) {
      const expired = `${head} Its text ${expiredOn(request.expiredAt)}.`;
      if (claims === "") return `${expired} Only this record of it is kept.${attached}`;
      return this.page(`${expired} What the agent claimed for each criterion is kept, below.${attached}`, claims, input, operation, "End of what is kept.");
    }
    const body = result.body.trim() === "" ? "" : quoteAgentText(result.body);
    if (claims === "" && body === "") return `${head} The agent left no report.${attached}`;
    return this.page(`${head}${attached}`, `${claims}${body}`, input, operation, "End of the report.");
  }

  /** Một trang của `text`: dừng ở số dòng xin đọc hoặc ở trần ký tự, cái nào tới trước. */
  private page(head: string, text: string, input: { ref: string; offset: number; limit: number }, operation: string, closing: string): string {
    // Một dòng rất dài được chia thành nhiều dòng, để không phần nào nằm ngoài tầm của `offset`.
    const lines = text.trimEnd().split("\n").flatMap((line) => chunksOf(line, EVIDENCE_LINE_CHARS));
    if (input.offset >= lines.length) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `${input.ref.trim()} has ${lines.length} lines; offset ${input.offset} is past the end.`,
        nextAction: `Call read_evidence again with an offset below ${lines.length}, or without one to start from the top.`,
      });
    }
    const page: string[] = [];
    let size = 0;
    let end = input.offset;
    while (end < lines.length && page.length < input.limit) {
      const line = lines[end] as string;
      if (page.length > 0 && size + line.length > this.limits.transcriptMaxChars) break;
      page.push(line);
      size += line.length + 1;
      end++;
    }
    const more = end < lines.length ? `More follows: call read_evidence again with offset ${end}.` : closing;
    const [first = "", ...rest] = head.split("\n");
    return `${first} Lines ${input.offset + 1}-${end} of ${lines.length}.${rest.length > 0 ? `\n${rest.join("\n")}` : ""}\n\n${page.join("\n")}\n\n${more}`;
  }

  /**
   * Kiểm và dựng phần đính kèm của một lần giao việc. Mỗi mục là một đường dẫn file hoặc một tham chiếu kết quả.
   * Một mục hỏng thì từ chối cả lần giao, nêu đủ mọi mục hỏng: agent không bao giờ bắt đầu với bộ tài liệu thiếu.
   */
  attach(caller: SessionRow, files: string[], operation: string, canRead: boolean): { items: Attachment[]; text: string } {
    if (files.length === 0) return { items: [], text: "" };
    const items: Attachment[] = [];
    const lines: string[] = [];
    const problems: string[] = [];
    for (const entry of [...new Set(files)]) {
      if (entry.startsWith("result:")) {
        try {
          const { result, ref } = this.resolve(caller.id, entry, operation);
          const expiredAt = this.expiredAt(result);
          if (expiredAt !== null) {
            problems.push(`${entry}: its text ${expiredOn(expiredAt)}, so there is nothing left to attach`);
            continue;
          }
          items.push({ kind: "result", target: result.id });
          lines.push(this.renderAttachedResult(result, ref, canRead));
        } catch (error) {
          problems.push(`${entry}: ${error instanceof Error ? error.message : String(error)}`);
        }
        continue;
      }
      const file = path.resolve(caller.cwd, entry);
      let stat;
      try {
        stat = statSync(file);
      } catch {
        problems.push(`${entry}: no such file (looked for ${file})`);
        continue;
      }
      if (!stat.isFile()) problems.push(`${entry}: not a file; name the files one by one`);
      else if (stat.size > this.limits.attachmentMaxBytes) problems.push(`${entry}: ${formatBytes(stat.size)} is over the ${formatBytes(this.limits.attachmentMaxBytes)} limit`);
      else {
        items.push({ kind: "file", target: file });
        lines.push(`- \`${file}\` (file, ${formatBytes(stat.size)})`);
      }
    }
    if (problems.length > 0) {
      throw new TroperoError({
        category: "invalid_request",
        operation,
        message: `Nothing was started: ${problems.length} of ${files.length} attachments cannot be used.\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
        nextAction: 'Fix "files" and call again.',
      });
    }
    return { items, text: `# Attached\nRead these before you start.\n${lines.join("\n")}` };
  }

  private renderAttachedResult(result: ResultRow, ref: string, canRead: boolean): string {
    const session = this.ledger.getSession(result.sessionId);
    const request = this.ledger.getRequest(result.requestId);
    const body = result.body.trim();
    const cut = body.length > this.limits.attachmentInlineChars;
    const claims = `${renderBranch(this.workOf(result, request), false)}${renderClaims(this.criteriaOf(result, request), result.claims?.gaps ?? null, this.limits.evidenceMaxChars)}`;
    // Thân là lời của agent đã viết ra nó: không để nó đóng được khối này hay giả tin hệ thống trong lời giao của agent khác.
    const shown = body === "" ? "(the agent left no report)" : quoteAgentText(truncateMiddle(body, this.limits.attachmentInlineChars));
    const more = cut ? (canRead ? `\n[Shortened. Read all of it with read_evidence, ref "${ref}".]` : "\n[Shortened by tropero.]") : "";
    const cause = result.reason ? `, cause ${result.reason}` : "";
    return `- \`${ref}\`: the report of ${session?.handle ?? "an agent"} on "${request?.title ?? ""}" (status ${result.status}${cause}). It is that agent's account, not a verified fact.\n<attached-result ref="${ref}">\n${claims}${shown}${more}\n</attached-result>`;
  }
}
