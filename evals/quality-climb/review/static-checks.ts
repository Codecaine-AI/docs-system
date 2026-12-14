// TypeBox's normal compiler calls new Function, which the offline CSP disallows.
// Docs uses only these two checks. Run the same schemas with its interpreter.
import { Value } from "@sinclair/typebox/value";
import type { TSchema } from "@sinclair/typebox";
export const TypeCompiler = {
  Compile: (schema: TSchema) => ({
    Check: (input: unknown) => Value.Check(schema, input),
    Errors: (input: unknown) => Value.Errors(schema, input),
  }),
};
