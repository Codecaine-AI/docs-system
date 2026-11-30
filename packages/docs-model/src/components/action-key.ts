"use client";

// The constructor knows where its declared prefix ends. Registry checks use
// the first separator to find the owner named by the key.
export function actionKeyType(action: string, separator = action.indexOf(".")): string | undefined {
  if (separator < 0 || action.slice(separator, separator + 1) !== "." || separator === action.length - 1) {
    return undefined;
  }
  return action.slice(0, separator);
}
