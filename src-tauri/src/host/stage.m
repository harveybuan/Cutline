#import <WebKit/WebKit.h>

// Lets the editor's page have clear areas, so a view behind it can show through.
void cutline_clear_background(void *handle) {
    WKWebView *view = (__bridge WKWebView *)handle;
    [view setValue:@NO forKey:@"drawsBackground"];
    view.underPageBackgroundColor = NSColor.clearColor;
}

// Puts a view behind the others in its window. Clicks then always reach the editor.
void cutline_send_behind(void *handle) {
    NSView *view = (__bridge NSView *)handle;
    [view.superview addSubview:view positioned:NSWindowBelow relativeTo:nil];
}
