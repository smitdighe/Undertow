// Undertow job worker. Run with: npm run worker  (or: npx tsx scripts/worker.ts)
// --drain: process until the queue is empty, then exit (useful for cron/tests).
import "dotenv/config";
import http from "node:http";
import { runWorker } from "@/lib/jobs/worker";
import { processJob } from "@/lib/jobs/process";
import { prisma } from "@/lib/prisma";
import { assertRequiredEnv, MissingEnvError, REQUIRED_EVAL_ENV } from "@/lib/env";

const drain = process.argv.includes("--drain");

/**
 * The worker has no HTTP surface of its own — it's a DB-polling loop. Hosts
 * whose free tier only offers a "web service" primitive (Render, for one)
 * require a bound port to consider the deploy healthy; without this the
 * process gets killed as "no open ports detected". PORT is only set by such
 * hosts, so this is a no-op everywhere else (local dev, --drain in CI).
 */
if (process.env.PORT) {
  const port = Number(process.env.PORT);
  http
    .createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    })
    .listen(port, () => {
      console.info(JSON.stringify({ event: "worker", msg: "health_server_listening", port }));
    });
}

// Fail fast before claiming any work: a missing key would otherwise surface
// mid-job, burning an attempt and leaving the job to retry until FAILED.
try {
  assertRequiredEnv(REQUIRED_EVAL_ENV);
} catch (err) {
  if (err instanceof MissingEnvError) {
    console.error(`worker cannot start: ${err.message}`);
    process.exit(1);
  }
  throw err;
}

runWorker({
  pollMs: 1500,
  idleExitPolls: drain ? 3 : Infinity,
  processJob,
})
  .catch((err) => {
    console.error("worker crashed:", err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
