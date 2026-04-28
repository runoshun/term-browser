declare module "pngjs" {
  class PNGImage {
    data: Uint8Array;
    height: number;
    width: number;
  }

  const pngjs: {
    PNG: {
      sync: {
        read(buffer: Buffer): PNGImage;
      };
    };
  };

  export default pngjs;
}
