import { randomUUID } from "node:crypto";

/** Kiểu có nhãn để không lẫn các loại id với nhau. */
export type Brand<T, B extends string> = T & { readonly __brand: B };

/** Id phiên trong sổ cái, ví dụ `ses_3f2a…`. */
export type SessionId = Brand<string, "SessionId">;
/** Id phiên do host cấp (Paseo: `agent.id`). */
export type HostSessionId = Brand<string, "HostSessionId">;
export type MessageId = Brand<string, "MessageId">;
export type OperationId = Brand<string, "OperationId">;
export type RequestId = Brand<string, "RequestId">;

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

export const newSessionId = (): SessionId => newId("ses") as SessionId;
export const newMessageId = (): MessageId => newId("msg") as MessageId;
export const newOperationId = (): OperationId => newId("op") as OperationId;
export const newRequestId = (): RequestId => newId("req") as RequestId;

export const asHostSessionId = (value: string): HostSessionId => value as HostSessionId;
export const asSessionId = (value: string): SessionId => value as SessionId;
export const asMessageId = (value: string): MessageId => value as MessageId;
export const asOperationId = (value: string): OperationId => value as OperationId;
