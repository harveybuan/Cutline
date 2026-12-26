#import <WebKit/WebKit.h>

// Lets the editor's page have clear areas, so a view behind it can show through.
void cutline_clear_background(void *handle) {
    WKWebView *view = (__bridge WKWebView *)handle;
    [view setValue:@NO forKey:@"drawsBackground"];
    view.underPageBackgroundColor = NSColor.clearColor;
}

// Two videos lie behind the editor, so clicks always reach the editor. The first is
// at the very back and the second lies over it.
void cutline_send_behind(void *handle, void *editor) {
    NSView *view = (__bridge NSView *)handle;
    NSView *front = (__bridge NSView *)editor;
    [view.superview addSubview:view
                    positioned:NSWindowBelow
                    relativeTo:front];
}

// A clear view keeps playing, which a hidden one would not.
void cutline_set_alpha(void *handle, double alpha) {
    ((__bridge NSView *)handle).alphaValue = alpha;
}
