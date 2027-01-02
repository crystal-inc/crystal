#import <AppKit/AppKit.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

// Mirrors ChromeRect in editor_chrome_paint.blood. The host supplies the
// current flipped AppKit drawing context for the duration of a chrome draw.
typedef struct { float x, y, w, h; } ChromeRect;

static NSRect chrome_rect(const ChromeRect *rect) {
    return NSMakeRect(rect->x, rect->y, rect->w, rect->h);
}

static NSColor *chrome_color(uint32_t rgb) {
    return [NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.0
                              green:((rgb >> 8) & 255) / 255.0
                               blue:(rgb & 255) / 255.0
                              alpha:1.0];
}

void crystal_chrome_fill(const ChromeRect *rect, float radius, uint32_t rgb) {
    CGContextRef ctx = NSGraphicsContext.currentContext.CGContext;
    CGContextSetFillColorWithColor(ctx, chrome_color(rgb).CGColor);
    CGRect bounds = chrome_rect(rect);
    if (radius <= 0.0) {
        CGContextFillRect(ctx, bounds);
        return;
    }
    CGPathRef path = CGPathCreateWithRoundedRect(bounds, radius, radius, NULL);
    CGContextAddPath(ctx, path);
    CGContextFillPath(ctx);
    CGPathRelease(path);
}

void crystal_chrome_clip(const ChromeRect *rect) {
    [NSGraphicsContext saveGraphicsState];
    CGContextClipToRect(NSGraphicsContext.currentContext.CGContext, chrome_rect(rect));
}

void crystal_chrome_unclip(void) {
    [NSGraphicsContext restoreGraphicsState];
}

// CrystalMark's angular C and dot, from shared/components/CrystalMark.tsx.
void crystal_chrome_mark(const ChromeRect *rect, uint32_t rgb) {
    CGContextRef ctx = NSGraphicsContext.currentContext.CGContext;
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, rect->x, rect->y);
    CGContextScaleCTM(ctx, rect->w / 81.0, rect->h / 81.0);
    CGContextSetFillColorWithColor(ctx, chrome_color(rgb).CGColor);
    CGContextBeginPath(ctx);
    CGContextMoveToPoint(ctx, 0, 40.5);
    CGContextAddCurveToPoint(ctx, 0, 38.478, 0.805, 36.539, 2.235, 35.111);
    CGContextAddLineToPoint(ctx, 35.146, 2.233);
    CGContextAddCurveToPoint(ctx, 38.128, -0.744, 42.961, -0.744, 45.942, 2.233);
    CGContextAddLineToPoint(ctx, 52.765, 9.049);
    CGContextAddCurveToPoint(ctx, 55.745, 12.025, 55.745, 16.852, 52.765, 19.828);
    CGContextAddLineToPoint(ctx, 45.942, 26.644);
    CGContextAddCurveToPoint(ctx, 38.391, 34.187, 30.890, 22.061, 25.293, 22.061);
    CGContextAddCurveToPoint(ctx, 23.506, 22.061, 22.088, 23.479, 22.088, 25.264);
    CGContextAddCurveToPoint(ctx, 22.088, 29.897, 28.912, 33.743, 28.912, 40.5);
    CGContextAddCurveToPoint(ctx, 28.912, 47.257, 22.088, 51.103, 22.088, 55.736);
    CGContextAddCurveToPoint(ctx, 22.088, 57.521, 23.506, 58.939, 25.293, 58.939);
    CGContextAddCurveToPoint(ctx, 30.890, 58.939, 38.391, 46.813, 45.942, 54.356);
    CGContextAddLineToPoint(ctx, 52.765, 61.172);
    CGContextAddCurveToPoint(ctx, 55.745, 64.148, 55.745, 68.975, 52.765, 71.951);
    CGContextAddLineToPoint(ctx, 45.942, 78.767);
    CGContextAddCurveToPoint(ctx, 42.961, 81.744, 38.128, 81.744, 35.146, 78.767);
    CGContextAddLineToPoint(ctx, 2.235, 45.89);
    CGContextAddCurveToPoint(ctx, 0.805, 44.461, 0, 42.522, 0, 40.5);
    CGContextClosePath(ctx);
    CGContextMoveToPoint(ctx, 66.5, 25);
    CGContextAddCurveToPoint(ctx, 68.532, 25, 70.48, 25.808, 71.916, 27.243);
    CGContextAddLineToPoint(ctx, 78.757, 34.084);
    CGContextAddCurveToPoint(ctx, 81.748, 37.075, 81.748, 41.925, 78.757, 44.916);
    CGContextAddLineToPoint(ctx, 71.916, 51.757);
    CGContextAddCurveToPoint(ctx, 68.925, 54.748, 64.075, 54.748, 61.084, 51.757);
    CGContextAddLineToPoint(ctx, 54.243, 44.916);
    CGContextAddCurveToPoint(ctx, 51.252, 41.925, 51.252, 37.075, 54.243, 34.084);
    CGContextAddLineToPoint(ctx, 61.084, 27.243);
    CGContextAddCurveToPoint(ctx, 62.52, 25.808, 64.468, 25, 66.5, 25);
    CGContextClosePath(ctx);
    CGContextFillPath(ctx);
    CGContextRestoreGState(ctx);
}

void crystal_chrome_icon(const ChromeRect *rect, const char *symbol, float size, uint32_t rgb) {
    NSString *name = [NSString stringWithUTF8String:symbol];
    NSImage *image = [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    NSImageSymbolConfiguration *config = [NSImageSymbolConfiguration configurationWithPointSize:size
                                                                                       weight:NSFontWeightMedium];
    if (@available(macOS 12.0, *)) {
        NSImageSymbolConfiguration *palette =
            [NSImageSymbolConfiguration configurationWithPaletteColors:@[chrome_color(rgb)]];
        config = [config configurationByApplyingConfiguration:palette];
    }
    image = [image imageWithSymbolConfiguration:config];
    NSSize ink = image.size;
    if (ink.width <= 0.0 || ink.height <= 0.0) {
        return;
    }
    NSRect centered = NSMakeRect(rect->x + (rect->w - ink.width) * 0.5,
                                  rect->y + (rect->h - ink.height) * 0.5,
                                  ink.width, ink.height);
    [image drawInRect:centered fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
             fraction:1.0 respectFlipped:YES hints:nil];
}

static void draw_text(const ChromeRect *rect, NSString *label, NSFont *font,
                      NSTextAlignment alignment, uint32_t rgb) {
    if (rect->w <= 0.0 || rect->h <= 0.0 || label.length == 0) {
        return;
    }
    NSCharacterSet *newlines = NSCharacterSet.newlineCharacterSet;
    if ([label rangeOfCharacterFromSet:newlines].location != NSNotFound) {
        label = [[label componentsSeparatedByCharactersInSet:newlines] componentsJoinedByString:@" "];
    }
    NSMutableParagraphStyle *paragraph = [NSMutableParagraphStyle new];
    paragraph.alignment = alignment;
    paragraph.lineBreakMode = NSLineBreakByTruncatingTail;
    NSDictionary *attributes = @{
        NSFontAttributeName: font,
        NSForegroundColorAttributeName: chrome_color(rgb),
        NSParagraphStyleAttributeName: paragraph,
    };
    CGFloat line_height = ceil(font.ascender - font.descender + font.leading);
    NSRect line = NSMakeRect(rect->x, rect->y + floor((rect->h - line_height) * 0.5),
                            rect->w, line_height + 1.0);
    [label drawWithRect:line options:NSStringDrawingUsesLineFragmentOrigin |
                                     NSStringDrawingTruncatesLastVisibleLine
             attributes:attributes];
}

void crystal_chrome_text(const ChromeRect *rect, const char *text, uint32_t suffix_id,
                         float size, uint32_t weight, uint32_t rgb) {
    NSString *label = [NSString stringWithUTF8String:text];
    if (suffix_id != 0) {
        label = [NSString stringWithFormat:@"%@ %u", label, suffix_id];
    }
    NSFontWeight font_weight = NSFontWeightRegular;
    if (weight == 1) {
        font_weight = NSFontWeightMedium;
    } else if (weight == 2) {
        font_weight = NSFontWeightSemibold;
    }
    draw_text(rect, label, [NSFont systemFontOfSize:size weight:font_weight], NSTextAlignmentLeft, rgb);
}

void crystal_chrome_number(const ChromeRect *rect, float value, uint32_t decimals, const char *suffix,
                           uint32_t align, uint32_t rgb) {
    NSString *label = @"—";
    if (isfinite(value)) {
        // A float in fixed point needs at most 39 integer digits plus sign
        // and decimals. Round away negative zero at the displayed precision.
        char digits[64];
        int precision = (int)MIN(decimals, 2);
        double half_unit = 0.5 * pow(0.1, precision);
        double normalized = fabs(value) < half_unit ? 0.0 : value;
        snprintf(digits, sizeof(digits), "%.*f", precision, normalized);
        if (precision > 0) {
            char *end = digits + strlen(digits);
            while (end[-1] == '0') {
                --end;
            }
            if (end[-1] == '.' || end[-1] == ',') {
                --end;
            }
            *end = '\0';
        }
        label = [NSString stringWithFormat:@"%s%s", digits, suffix];
    }
    NSTextAlignment alignment = align == 1 ? NSTextAlignmentCenter : NSTextAlignmentRight;
    draw_text(rect, label, [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightMedium], alignment, rgb);
}
