import { isValidSize } from "./dimensions.js";
export const widthError = value => value == null || (typeof value === "string" && value.trim() === "") || isValidSize(value)
  ? "" : "Width must be a positive decimal number.";
