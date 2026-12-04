import { inboxAnswer, inboxDecide, inboxList } from "../shared/contracts.ts";
import { act, read, type Relay } from "./relay.ts";

/** Everything the screens ask of tropero, except the watch on the trees. A call that is not in this table does not exist. */
export const RELAYS: readonly Relay[] = [read(inboxList, "inbox"), act(inboxDecide, "decide"), act(inboxAnswer, "answer")];
