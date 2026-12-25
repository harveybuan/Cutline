// Rasterize once per title using the same system fonts as WebKit. Text is
// never interpreted as a filter expression, command line, script, or markup.
// Returns 1 when written, 2 when the drive is full and 0 for any other failure.
#import <AppKit/AppKit.h>

int cutline_render_title(const char *path, const char *text, uint32_t rgb,
                         uint32_t size, uint32_t width, uint32_t height,
                         double x, double y) {
    @autoreleasepool {
        NSBitmapImageRep *image = [[NSBitmapImageRep alloc]
            initWithBitmapDataPlanes:NULL pixelsWide:width pixelsHigh:height
            bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
            colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
        if (!image) return 0;
        NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:image];
        if (!context) return 0;
        NSFont *font = [NSFont fontWithName:@"HelveticaNeue-Bold" size:size]
            ?: [NSFont boldSystemFontOfSize:size];
        NSColor *color = [NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.
            green:((rgb >> 8) & 255) / 255. blue:(rgb & 255) / 255. alpha:1.];
        NSDictionary *style = @{NSFontAttributeName:font, NSForegroundColorAttributeName:color};
        NSArray<NSString *> *lines = [@(text) componentsSeparatedByString:@"\n"];
        [NSGraphicsContext saveGraphicsState];
        NSGraphicsContext.currentContext = context;
        NSRectFillUsingOperation(NSMakeRect(0, 0, width, height), NSCompositingOperationClear);
        // AppKit bitmaps are bottom-up in drawing coordinates.
        double center = height - y + (lines.count - 1) * size * 0.6;
        for (NSString *line in lines) {
            NSSize bounds = [line sizeWithAttributes:style];
            [line drawAtPoint:NSMakePoint(x - bounds.width / 2, center - bounds.height / 2)
               withAttributes:style];
            center -= size * 1.2;
        }
        [NSGraphicsContext restoreGraphicsState];
        NSData *png = [image representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        NSError *error = nil;
        if ([png writeToFile:@(path) options:0 error:&error]) return 1;
        NSError *cause = error.userInfo[NSUnderlyingErrorKey];
        BOOL full = ([error.domain isEqualToString:NSCocoaErrorDomain]
                     && error.code == NSFileWriteOutOfSpaceError)
            || ([cause.domain isEqualToString:NSPOSIXErrorDomain] && cause.code == ENOSPC);
        return full ? 2 : 0;
    }
}
