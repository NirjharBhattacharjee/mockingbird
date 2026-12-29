import { totalmem } from "node:os";

const GB = 1024 ** 3;
/** The memory one heavy job is planned to stay under: a third of the computer's, 4 GB at most. */
export const jobMemory = (total = totalmem()) => Math.min(4 * GB, total / 3);
