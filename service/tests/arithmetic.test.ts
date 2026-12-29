import { describe, expect, it } from "vitest";
import { evaluateArithmetic, extractArithmeticExpression } from "../src/answer/arithmetic.js";

describe("extractArithmeticExpression", () => {
  it("extracts a fully spoken-word question (the 'two plus two' case)", () => {
    expect(extractArithmeticExpression("What is two plus two?")).toBe("2+2");
  });

  it("extracts digits with symbolic operators", () => {
    expect(extractArithmeticExpression("What is 2 + 2?")).toBe("2+2");
  });

  it("extracts digits with worded operators", () => {
    expect(extractArithmeticExpression("what is 15 plus 7")).toBe("15+7");
    expect(extractArithmeticExpression("calculate 20 divided by 4")).toBe("20/4");
    expect(extractArithmeticExpression("what is 6 times 7")).toBe("6*7");
  });

  it("extracts a spoken compound tens-and-ones number", () => {
    expect(extractArithmeticExpression("what is twenty two plus five")).toBe("22+5");
  });

  it("returns null for a question with no arithmetic", () => {
    expect(extractArithmeticExpression("What do you think about AI onboarding?")).toBeNull();
  });
});

describe("evaluateArithmetic", () => {
  it("adds", () => expect(evaluateArithmetic("2+2")).toBe(4));
  it("respects operator precedence", () => expect(evaluateArithmetic("2+3*4")).toBe(14));
  it("handles parentheses", () => expect(evaluateArithmetic("(2+3)*4")).toBe(20));
  it("handles unary minus", () => expect(evaluateArithmetic("-5+10")).toBe(5));
  it("handles decimals", () => expect(evaluateArithmetic("1.5+2.5")).toBe(4));

  it("throws on division by zero rather than returning Infinity", () => {
    expect(() => evaluateArithmetic("5/0")).toThrow();
  });

  it("throws on malformed input instead of silently coercing", () => {
    expect(() => evaluateArithmetic("2+")).toThrow();
    expect(() => evaluateArithmetic("")).toThrow();
  });
});
