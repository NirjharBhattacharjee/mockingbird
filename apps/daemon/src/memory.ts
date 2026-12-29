import { totalmem } from "node:os";

const GB = 1024 ** 3;
/** The most memory a job may ask for before it's refused: a third of the computer's (#1356). */
export const mostMemory = (total = totalmem()) => total / 3;
/** What one heavy job is planned to stay under, where it can be made smaller: as much, but 4 GB at most. */
export const jobMemory = (total = totalmem()) => Math.min(4 * GB, mostMemory(total));
