import { agentStop, configRead, configWrite, dayRaise, definitionsRead, halt, inboxAnswer, inboxDecide, inboxList, overviewRead, projectTrust, projectsRead, restart, resume, roomsRead, seatClose, seatOpen, seatRenew, sessionCall, treeRaise, triggerChange, triggerRemove, triggersRead } from "../shared/contracts.ts";
import { act, read, type Relay } from "./relay.ts";

/** Everything the screens ask of tropero, except the watch on the trees. A call that is not in this table does not exist. */
export const RELAYS: readonly Relay[] = [
  read(overviewRead, "status"),
  act(halt, "halt"),
  act(resume, "resume"),
  act(dayRaise, "budget/environment"),
  act(seatRenew, "renew"),
  act(seatClose, "close"),
  act(agentStop, "stop"),
  act(treeRaise, "budget"),
  act(sessionCall, "call"),
  read(projectsRead, "projects"),
  act(projectTrust, "trust"),
  act(seatOpen, "seat"),
  read(configRead, "config"),
  act(configWrite, "config"),
  act(restart, "restart"),
  read(definitionsRead, "definitions"),
  read(triggersRead, "triggers"),
  act(triggerChange, "trigger/change"),
  act(triggerRemove, "trigger/remove"),
  read(roomsRead, "rooms"),
  read(inboxList, "inbox"),
  act(inboxDecide, "decide"),
  act(inboxAnswer, "answer"),
];
