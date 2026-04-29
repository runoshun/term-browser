declare module "pngjs" {
  class PNGImage {
    constructor(options: { height: number; width: number });
    data: Uint8Array;
    height: number;
    width: number;
  }

  const pngjs: {
    PNG: typeof PNGImage & {
      sync: {
        read(buffer: Buffer): PNGImage;
        write(png: PNGImage): Buffer;
      };
    };
  };

  export default pngjs;
}
