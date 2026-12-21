// heic-convert 2.1.0 không kèm type definitions.
declare module "heic-convert" {
  interface HeicConvertOptions {
    buffer: Buffer | ArrayBuffer;
    format: "JPEG" | "PNG";
    quality?: number;
  }
  function convert(options: HeicConvertOptions): Promise<ArrayBuffer>;
  export default convert;
}
