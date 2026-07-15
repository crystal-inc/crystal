#import <Foundation/Foundation.h>

typedef struct {
    uint8_t *ptr;
    size_t len;
} GlazeGuestBuffer;

extern GlazeGuestBuffer glaze_guest_execute_copy(const uint8_t *request, size_t request_len);
extern void glaze_guest_buffer_free(GlazeGuestBuffer buffer);

@protocol GlazePluginHostProtocol
- (void)authenticate:(NSData *)secret withReply:(void (^)(BOOL accepted))reply;
- (void)execute:(NSData *)request
          secret:(NSData *)secret
       withReply:(void (^)(NSData *response))reply;
@end

@interface GlazePluginSession : NSObject <GlazePluginHostProtocol>
@property(nonatomic, copy) NSData *sessionSecret;
@end

@implementation GlazePluginSession

- (void)authenticate:(NSData *)secret withReply:(void (^)(BOOL))reply {
    if (secret.length != 32 || self.sessionSecret != nil) {
        reply(NO);
        return;
    }
    self.sessionSecret = [secret copy];
    reply(YES);
}

- (void)execute:(NSData *)request
          secret:(NSData *)secret
       withReply:(void (^)(NSData *))reply {
    if (self.sessionSecret == nil || ![self.sessionSecret isEqualToData:secret]) {
        static const char denied[] =
            "{\"status\":\"error\",\"kind\":\"Unauthorized\",\"message\":\"invalid session\"}";
        reply([NSData dataWithBytes:denied length:sizeof(denied) - 1]);
        return;
    }
    GlazeGuestBuffer response = glaze_guest_execute_copy(request.bytes, request.length);
    NSData *data = [NSData dataWithBytes:response.ptr length:response.len];
    glaze_guest_buffer_free(response);
    reply(data);
}
@end

@interface GlazePluginListenerDelegate : NSObject <NSXPCListenerDelegate>
@end

@implementation GlazePluginListenerDelegate
- (BOOL)listener:(NSXPCListener *)listener
    shouldAcceptNewConnection:(NSXPCConnection *)connection {
    (void)listener;
    connection.exportedInterface =
        [NSXPCInterface interfaceWithProtocol:@protocol(GlazePluginHostProtocol)];
    connection.exportedObject = [GlazePluginSession new];
    [connection resume];
    return YES;
}
@end

int main(void) {
    @autoreleasepool {
        NSXPCListener *listener = [NSXPCListener serviceListener];
        GlazePluginListenerDelegate *delegate = [GlazePluginListenerDelegate new];
        listener.delegate = delegate;
        [listener resume];
    }
    return 0;
}
