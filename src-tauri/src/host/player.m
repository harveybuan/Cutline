#import <WebKit/WebKit.h>

// WKWebView normally omits the referrer for custom desktop protocols.
// Give only this standalone player a base URL matching the bundle identifier.
void cutline_load_player(void *handle, const char *html) {
    WKWebView *view = (__bridge WKWebView *)handle;
    [view loadHTMLString:[NSString stringWithUTF8String:html]
                  baseURL:[NSURL URLWithString:@"https://studio.cutline.desktop/"]];
}
