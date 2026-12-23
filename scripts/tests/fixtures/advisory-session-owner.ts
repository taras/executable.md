/** A process that owns one agent session until it is killed, under its own runtime. */
import { main, suspend } from "effection";
import process from "node:process";
import { advisorySessionHost, SESSION } from "../advisory-lock-hosts.ts";

// A pending timer: with nothing on the event loop the runtime exits by itself,
// which would release the lock without the kill this process exists for.
setInterval(() => {}, 60_000);

await main(function* () {
  const outcome = yield* advisorySessionHost(process.argv[2]!).coordinator.coordinate(
    SESSION,
    { kind: "native-launch", operationId: "killed-owner" },
    function* () {
      console.log("held");
      yield* suspend();
    },
  );
  console.log(outcome.ok ? "ended" : outcome.error.name);
});
