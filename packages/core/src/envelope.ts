import type { MessageId, RequestId } from "./ids.ts";

/** Dấu nhận diện tin, ví dụ `<tropero-message id="msg_3f2a…"/>`. */
export function messageMarker(id: MessageId): string {
  return `<tropero-message id="${id}"/>`;
}

/** Gắn dấu vào cuối nội dung tin: `"làm X\n\n<tropero-message id="msg_…"/>"`. */
export function wrapMessage(id: MessageId, body: string): string {
  return `${body.trimEnd()}\n\n${messageMarker(id)}`;
}

/** Dấu nhận diện một yêu cầu giao việc trong prompt của phiên con, ví dụ `<tropero-request id="req_3f2a…"/>`. */
export function requestMarker(id: RequestId): string {
  return `<tropero-request id="${id}"/>`;
}
