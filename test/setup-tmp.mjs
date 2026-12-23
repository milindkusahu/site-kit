import { afterAll } from "vitest";
import { removeTmp } from "./tmp.mjs";

afterAll(removeTmp);
