export const isWholePieces = (value) => {
  if (value === "" || value == null) return false;
  const text = String(value).trim();
  return /^(?:\d+(?:\.0*)?|\.0+)$/.test(text) && Number.isSafeInteger(Number(text));
};
export const pieceValue = (value) => isWholePieces(value) ? Number(value) : 0;
export const formatPieces = (value) => String(pieceValue(value));
