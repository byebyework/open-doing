import { describe, expect, it } from "vitest";

import {
  formatTaskIdentifier,
  isValidWorkspacePrefix,
  parseTaskIdentifier,
} from "./task-identifier";

describe("formatTaskIdentifier", () => {
  it("formats prefix and number as PREFIX-NUMBER", () => {
    expect(formatTaskIdentifier("ENG", 123)).toBe("ENG-123");
    expect(formatTaskIdentifier("A1", 1)).toBe("A1-1");
  });
});

describe("parseTaskIdentifier", () => {
  it("parses a valid identifier", () => {
    expect(parseTaskIdentifier("ENG-123")).toEqual({ prefix: "ENG", number: 123 });
    expect(parseTaskIdentifier("A1-1")).toEqual({ prefix: "A1", number: 1 });
    expect(parseTaskIdentifier("ABCDE-42")).toEqual({ prefix: "ABCDE", number: 42 });
  });

  it("rejects lowercase prefixes", () => {
    expect(parseTaskIdentifier("eng-123")).toBeNull();
  });

  it("rejects number 0 and leading zeros", () => {
    expect(parseTaskIdentifier("ENG-0")).toBeNull();
    expect(parseTaskIdentifier("ENG-01")).toBeNull();
  });

  it("rejects prefixes shorter than 2 or longer than 5 chars", () => {
    expect(parseTaskIdentifier("E-1")).toBeNull();
    expect(parseTaskIdentifier("ABCDEF-1")).toBeNull();
  });

  it("rejects a prefix starting with a digit and a bare uuid", () => {
    expect(parseTaskIdentifier("1ENG-1")).toBeNull();
    expect(parseTaskIdentifier("0b3f1c2e-7a9d-4c1e-9f10-123456789abc")).toBeNull();
  });
});

describe("isValidWorkspacePrefix", () => {
  it("accepts 2–5 uppercase letters/digits starting with a letter", () => {
    for (const prefix of ["ENG", "A1", "ABCDE", "T2D3"]) {
      expect(isValidWorkspacePrefix(prefix)).toBe(true);
    }
  });

  it("rejects invalid prefixes", () => {
    for (const prefix of ["E", "ABCDEF", "eng", "1ENG", "E-G", ""]) {
      expect(isValidWorkspacePrefix(prefix)).toBe(false);
    }
  });
});
