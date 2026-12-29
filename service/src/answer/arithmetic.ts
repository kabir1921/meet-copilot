import { wordsToDigits } from "./numberWords.js";

/** Pulls a bare arithmetic expression out of a spoken question. Returns null if none found. */
export function extractArithmeticExpression(question: string): string | null {
  let q = question.toLowerCase();
  q = q.replace(/what('|’)?s|what is|whats|calculate|compute|equals?/g, " ");
  q = wordsToDigits(q);
  q = q.replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-");
  q = q.replace(/\btimes\b|\bmultiplied by\b/g, "*").replace(/\bdivided by\b/g, "/");
  q = q.replace(/[?]/g, "");

  const match = q.match(/-?\d+(\.\d+)?(\s*[-+*/]\s*-?\d+(\.\d+)?)+/);
  if (!match) return null;
  return match[0].replace(/\s+/g, "");
}

/** Safe recursive-descent evaluator for + - * / and parentheses. Never uses eval/Function. */
export function evaluateArithmetic(expr: string): number {
  let i = 0;

  function peek(): string | undefined {
    return expr[i];
  }

  function parseExpr(): number {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = expr[i++];
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  }

  function parseTerm(): number {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = expr[i++];
      const rhs = parseFactor();
      if (op === "/" && rhs === 0) throw new Error("Division by zero");
      value = op === "*" ? value * rhs : value / rhs;
    }
    return value;
  }

  function parseFactor(): number {
    if (peek() === "-") {
      i++;
      return -parseFactor();
    }
    if (peek() === "(") {
      i++;
      const value = parseExpr();
      if (peek() === ")") i++;
      else throw new Error("Missing closing parenthesis");
      return value;
    }
    const start = i;
    while (i < expr.length && /[0-9.]/.test(expr[i])) i++;
    if (start === i) throw new Error(`Unexpected character at ${i}: ${expr[i] ?? "<end>"}`);
    return parseFloat(expr.slice(start, i));
  }

  if (expr.length === 0) throw new Error("Empty expression");
  const result = parseExpr();
  if (i !== expr.length) throw new Error(`Unexpected trailing input: ${expr.slice(i)}`);
  if (!Number.isFinite(result)) throw new Error("Result is not finite");
  return result;
}
