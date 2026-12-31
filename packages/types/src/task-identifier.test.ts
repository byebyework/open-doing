import { describe, expect, it } from "vitest";

import {
  formatTaskIdentifier,
  isValidWorkspacePrefix,
  parseTaskIdentifier,
  suggestFreeWorkspacePrefix,
  suggestWorkspacePrefix,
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

describe("suggestWorkspacePrefix", () => {
  it("derives uppercase alnum prefix from the name, capped at 5 chars", () => {
    expect(suggestWorkspacePrefix("Growth Squad")).toBe("GROWT");
    expect(suggestWorkspacePrefix("open-doing")).toBe("OPEND");
    expect(suggestWorkspacePrefix("Eng")).toBe("ENG");
  });

  it("prefixes a leading digit with W", () => {
    expect(suggestWorkspacePrefix("1password")).toBe("W1PAS");
  });

  it("pads a single-character base to two chars", () => {
    expect(suggestWorkspacePrefix("A")).toBe("AWS");
  });

  it("falls back to WS when the name has no alnum characters", () => {
    expect(suggestWorkspacePrefix("开放做事")).toBe("WS");
    expect(suggestWorkspacePrefix("")).toBe("WS");
    expect(suggestWorkspacePrefix("   ")).toBe("WS");
  });
});

describe("suggestFreeWorkspacePrefix", () => {
  it("returns the base suggestion when it is free", () => {
    expect(suggestFreeWorkspacePrefix("Growth Squad", ["OTHER", "TEAM1"])).toBe("GROWT");
  });

  it("appends a counter suffix when the base is taken, staying valid and <=5 chars", () => {
    const taken = suggestWorkspacePrefix("Growth Squad");
    const suggestion = suggestFreeWorkspacePrefix("Growth Squad", [taken]);
    expect(suggestion).not.toBe(taken);
    expect(isValidWorkspacePrefix(suggestion)).toBe(true);
    expect(suggestion).toBe("GROW2");
  });

  it("skips multiple collisions", () => {
    const suggestion = suggestFreeWorkspacePrefix("Growth Squad", ["GROWT", "GROW2", "GROW3"]);
    expect(suggestion).toBe("GROW4");
    expect(isValidWorkspacePrefix(suggestion)).toBe(true);
  });

  it("handles the WS fallback colliding with an existing WS", () => {
    expect(suggestFreeWorkspacePrefix("开放做事", ["WS"])).toBe("WS2");
    expect(isValidWorkspacePrefix(suggestFreeWorkspacePrefix("开放做事", ["WS"]))).toBe(true);
  });
});
