import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// AI call logs older than AI_LOG_RETENTION_DAYS (default 90) are deleted nightly.
crons.daily("purge old AI call logs", { hourUTC: 3, minuteUTC: 15 }, internal.usage.purgeLogs, {});

export default crons;
