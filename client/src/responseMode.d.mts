export type ResponseMode = "voice" | "text";
export function detectResponseModeCommand(value: string): ResponseMode | null;
export function detectStopCommand(value: string): boolean;
