import process from "node:process";

const emit = process.stdin.emit.bind(process.stdin);
process.stdin.emit = (...args) => {
  const emitted = emit(...args);
  if (args[0] === "data") {
    process.stderr.write("xmd-submit-input-owned\n");
  }
  return emitted;
};
