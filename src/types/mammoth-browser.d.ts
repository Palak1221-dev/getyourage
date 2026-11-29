declare module "mammoth/mammoth.browser.min.js" {
  export interface MammothResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }
  export interface MammothBrowser {
    convertToHtml(
      input: { arrayBuffer: ArrayBuffer },
      options?: Record<string, unknown>
    ): Promise<MammothResult>;
    extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>;
  }
  const mammoth: MammothBrowser;
  export default mammoth;
  export { convertToHtml, extractRawText } from "mammoth/mammoth.browser.min.js";
}
