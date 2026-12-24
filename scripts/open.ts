import { spawn } from "node:child_process";

/**
 * Opens the call page that `pnpm live` serves on another computer, in this computer's browser.
 * The page listens on its own computer's loopback only, and a browser allows the microphone only
 * on localhost or HTTPS, so an SSH tunnel brings it to this computer's loopback under the same port:
 * the page's server accepts no other Host name.
 */
const [host = process.env.CALL_HOST] = process.argv.slice(2);
if (!host) {
  console.error("Name the computer that runs `pnpm live`: pnpm open <computer>");
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8300);
const address = `http://localhost:${port}/`;

const tunnel = spawn(
  "ssh",
  ["-N", "-o", "ExitOnForwardFailure=yes", "-L", `127.0.0.1:${port}:127.0.0.1:${port}`, host],
  { stdio: ["ignore", "inherit", "inherit"] },
);
tunnel.once("exit", (code) => {
  console.error(`The tunnel to ${host} ended${code ? ` with code ${code}` : ""}.`);
  process.exit(code ?? 1);
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => tunnel.kill());

for (let tries = 0; ; tries++) {
  try {
    if ((await fetch(address, { signal: AbortSignal.timeout(2000) })).ok) break;
  } catch {}
  if (tries === 30) {
    console.error(`Nothing answered at ${address}. Is \`pnpm live\` running on ${host}?`);
    tunnel.kill();
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
const command = process.platform === "darwin" ? "open" : "xdg-open";
spawn(command, [address], { stdio: "ignore" }).unref();
console.log(`Opened ${address} through ${host}. Press Ctrl-C to close the tunnel.`);
