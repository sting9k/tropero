# Sessions on another machine

A Lead can write to the Leads of a tropero on another machine of yours, and a Manager to its Managers. Each machine runs its own tropero with its own sessions. What crosses is messages, never control: no session is opened, given work or stopped from the other machine (D111).

## Setting it up

On one machine, connect its Paseo with the other machine's Paseo. On both machines, switch the settings on and restart the daemon:

```bash
paseo host add <connection>
```

```bash
tropero config set peers.enabled true
tropero config set peers.remote true
tropero config set peers.name laptop     # how this machine is called on the other one
```

One connection is enough, in either direction: the machine whose Paseo is connected with the other one carries the messages both ways. tropero opens no port of its own for this. It keeps a workspace without agents on its Paseo, named `tropero · mail`, as its mailbox. Leave it there.

## Using it

A session on the other machine shows in `list_peers` as `lead-1@devbox`, and that is the name `message_peer` takes. A message from there reaches its reader like any message between sessions, marked as written by a peer on another machine, with the time it was sent. The limits of [messages.md](messages.md#limits) apply.

A peer on another machine sees none of your files, branches or results. Write what it needs into the message.

`tropero status` has a line for the other machines: when each was last heard, and how many messages wait for it.

## What is guaranteed

- **Once, in order.** A message is delivered once, in the order it was sent, however often the connection drops or either tropero restarts (D112).
- **It waits.** While the other machine is away the message waits, for as long as that takes. After `limits.remoteMailNoticeHours` without the other tropero taking it, its sender is told once that it still waits, and why as far as tropero can tell: the other machine is not heard from, or its reader already holds as many unread messages from that sender as it accepts.
- **A refusal is reported.** When the other tropero refuses the message, or its reader is closed before reading it, the sender is told why: the reader was closed; there is no such session; it takes no messages from peers (the peer channel is off there, or its role is not the sender's); the tropero it belonged to no longer runs on that machine; the message is too long; a different message already came under the same number; or that tropero could not read it, perhaps because the two run different versions.

## Names

- Without `peers.name`, a machine is called by the first characters of its Paseo id. tropero never reads the computer's own name itself: it would appear in the prompts of agents on the other machine.
- The label you give a machine when you connect the two Paseo (`paseo host add --label`) counts over the name that machine calls itself, and tropero uses it as it is. The Paseo app fills that label with the other computer's own name unless you type one, so type a short one (B33).

## Things to know

- **A quiet machine.** A machine whose connection is down keeps the list of sessions this machine last read there, and is marked quiet after three minutes. A session of a machine not heard from for 7 days is no longer listed in `list_peers`; messages already waiting for it stay queued.
- **One tropero for each Paseo.** Two tropero that share one Paseo and both have `peers.remote` on take the one mailbox from each other, and messages for either are refused. A new tropero (a new ledger) on the same Paseo takes the mailbox over; messages sent to the old one are refused as gone.
- **Do not copy the ledger.** A copy of `ledger.db` on a second machine is the same tropero twice. The two carry no message between them, and each daemon's log says so. Start one of them with a new data directory.
- **Messages are not signed.** Whoever can use the Paseo of either machine, any agent with a shell on them included, can write a message that carries a session's name. This is why a reader is told that a peer's message is information and never an order. What lies in a mailbox is read as data: a record that does not match its own seal, or that names a session with something that is not a name, is not taken (D113, D117).
