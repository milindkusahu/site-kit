import { afterAll } from "vitest";
import { removeTmp } from "./tmp.mjs";

// GitHub sets CI, and `site-kit held --rebuild` refuses to run there on purpose. Tests start without it, so they do the same on every
// machine; the test of that refusal sets it itself.
delete process.env.CI;

afterAll(removeTmp);
