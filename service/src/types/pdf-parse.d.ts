declare module "pdf-parse" {
  interface PdfParseResult {
    text: string;
    numpages: number;
  }
  interface PdfParseOptions {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pagerender?: (pageData: any) => Promise<string> | string;
  }
  function pdfParse(dataBuffer: Buffer, options?: PdfParseOptions): Promise<PdfParseResult>;
  export default pdfParse;
}
