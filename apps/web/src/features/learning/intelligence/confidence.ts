/*
 * LI-2 — Mastery confidence. The engine now lives in @ogc/contracts so the demo and the
 * Platform API share ONE implementation (owner 04/12). This module re-exports it unchanged
 * for existing demo imports.
 */
export { computeConfidence, bandFor } from "@ogc/contracts";
