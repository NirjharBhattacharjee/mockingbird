// osascript -l JavaScript apple.js <in.png> <out.png> ...: each picture through Apple's own auto-enhance, the wand in Photos.
ObjC.import("AppKit");
ObjC.import("CoreImage");

// biome-ignore lint/correctness/noUnusedVariables: osascript calls it
function run(files) {
  for (let i = 0; i + 1 < files.length; i += 2) {
    let picture = $.CIImage.imageWithContentsOfURL($.NSURL.fileURLWithPath(files[i]));
    const all = picture.extent;
    const filters = picture.autoAdjustmentFiltersWithOptions(
      $({ kCIImageAutoAdjustRedEye: false }),
    );
    for (let k = 0; k < filters.count; k++) {
      const filter = filters.objectAtIndex(k);
      filter.setValueForKey(picture, "inputImage");
      picture = filter.outputImage;
    }
    $.NSBitmapImageRep.alloc
      .initWithCIImage(picture.imageByCroppingToRect(all))
      .representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $())
      .writeToFileAtomically(files[i + 1], true);
  }
}
