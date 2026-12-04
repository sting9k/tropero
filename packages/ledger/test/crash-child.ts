// The child process for the "killed in the middle of a transaction" case. Not a test file.
import { asHostSessionId } from "@tropero/core";
import { Ledger } from "@tropero/ledger";

const ledger = Ledger.open(process.argv[2] as string);

// The intent is committed before "touching the host".
ledger.beginOperation("create_session", { label: "crash-test" });

ledger.transaction(() => {
  const session = ledger.insertSession({
    host: "fake",
    hostSessionId: asHostSessionId("crash-1"),
    provider: "fake/model",
    role: "lead",
    cwd: "/tmp",
  });
  ledger.enqueueMessage({ recipientId: session.id, kind: "task", body: "unfinished work", behavior: "queue" });
  process.kill(process.pid, "SIGKILL");
});
