import type { MessageId, RequestId } from "./ids.ts";

export function messageMarker(id: MessageId): string {
  return `<tropero-message id="${id}"/>`;
}

export function wrapMessage(id: MessageId, body: string): string {
  return `${body.trimEnd()}\n\n${messageMarker(id)}`;
}

export function requestMarker(id: RequestId): string {
  return `<tropero-request id="${id}"/>`;
}
