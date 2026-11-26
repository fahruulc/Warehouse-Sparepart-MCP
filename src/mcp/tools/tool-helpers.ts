import { DomainError, ERROR_CODES } from "../../domain/errors.js";

export function formatToolSuccess(data: unknown, textSummary?: string) {
  const jsonStr = JSON.stringify(data, null, 2);
  const text = textSummary ? `${textSummary}\n\n\`\`\`json\n${jsonStr}\n\`\`\`` : jsonStr;
  return {
    content: [
      {
        type: "text" as const,
        text,
      },
    ],
  };
}

export function formatToolError(err: unknown) {
  const code = err instanceof DomainError ? err.code : ERROR_CODES.INTERNAL_ERROR;
  const message = err instanceof Error ? err.message : "An unexpected error occurred.";
  const retryable = err instanceof DomainError ? err.retryable : false;

  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            success: false,
            error: code,
            message,
            retryable,
          },
          null,
          2
        ),
      },
    ],
  };
}
