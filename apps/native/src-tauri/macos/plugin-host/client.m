#import <Foundation/Foundation.h>

@protocol GlazePluginHostProtocol
- (void)authenticate:(NSData *)secret withReply:(void (^)(BOOL accepted))reply;
- (void)execute:(NSData *)request
          secret:(NSData *)secret
       withReply:(void (^)(NSData *response))reply;
@end

@interface GlazeXpcClient : NSObject
@property(nonatomic, strong) NSXPCConnection *connection;
@property(atomic) BOOL alive;
@end

@implementation GlazeXpcClient
@end

typedef struct {
    uint8_t *ptr;
    size_t len;
    int32_t status;
} GlazeXpcResponse;

static char *copy_error(NSString *message) {
    return strdup(message.UTF8String ?: "unknown XPC error");
}

void *glaze_xpc_client_create(
    const char *service_name,
    const char *code_signing_requirement,
    char **error_out
) {
    if (error_out) *error_out = NULL;
    if (!service_name || !code_signing_requirement) {
        if (error_out) *error_out = copy_error(@"invalid XPC service configuration");
        return NULL;
    }

    NSString *service = [NSString stringWithUTF8String:service_name];
    NSString *requirement = [NSString stringWithUTF8String:code_signing_requirement];
    if (!service || !requirement) {
        if (error_out) *error_out = copy_error(@"invalid UTF-8 XPC service configuration");
        return NULL;
    }

    GlazeXpcClient *client = [GlazeXpcClient new];
    client.alive = YES;
    client.connection = [[NSXPCConnection alloc] initWithServiceName:service];
    client.connection.remoteObjectInterface =
        [NSXPCInterface interfaceWithProtocol:@protocol(GlazePluginHostProtocol)];
    client.connection.codeSigningRequirement = requirement;
    __weak GlazeXpcClient *weakClient = client;
    client.connection.interruptionHandler = ^{ weakClient.alive = NO; };
    client.connection.invalidationHandler = ^{ weakClient.alive = NO; };
    [client.connection resume];
    return (void *)CFBridgingRetain(client);
}

int32_t glaze_xpc_client_authenticate(
    void *opaque_client,
    const uint8_t *secret,
    size_t secret_len,
    uint64_t timeout_millis
) {
    if (!opaque_client || !secret || secret_len != 32) return 2;
    GlazeXpcClient *client = (__bridge GlazeXpcClient *)opaque_client;
    if (!client.alive) return 3;

    dispatch_semaphore_t completed = dispatch_semaphore_create(0);
    __block int32_t result = 3;
    id<GlazePluginHostProtocol> proxy =
        [client.connection remoteObjectProxyWithErrorHandler:^(__unused NSError *error) {
            client.alive = NO;
            dispatch_semaphore_signal(completed);
        }];
    NSData *secretData = [NSData dataWithBytes:secret length:secret_len];
    [proxy authenticate:secretData withReply:^(BOOL accepted) {
        result = accepted ? 0 : 1;
        dispatch_semaphore_signal(completed);
    }];
    dispatch_time_t deadline = dispatch_time(
        DISPATCH_TIME_NOW,
        (int64_t)(timeout_millis * NSEC_PER_MSEC)
    );
    if (dispatch_semaphore_wait(completed, deadline) != 0) {
        client.alive = NO;
        [client.connection invalidate];
        return 3;
    }
    return result;
}

bool glaze_xpc_client_is_alive(void *opaque_client) {
    if (!opaque_client) return false;
    return ((__bridge GlazeXpcClient *)opaque_client).alive;
}

GlazeXpcResponse glaze_xpc_client_execute(
    void *opaque_client,
    const uint8_t *secret,
    size_t secret_len,
    const uint8_t *request,
    size_t request_len,
    uint64_t timeout_millis
) {
    GlazeXpcResponse failed = { .ptr = NULL, .len = 0, .status = 3 };
    if (!opaque_client || !secret || secret_len != 32 || (!request && request_len != 0)) {
        failed.status = 2;
        return failed;
    }
    GlazeXpcClient *client = (__bridge GlazeXpcClient *)opaque_client;
    if (!client.alive) return failed;

    dispatch_semaphore_t completed = dispatch_semaphore_create(0);
    __block GlazeXpcResponse result = failed;
    id<GlazePluginHostProtocol> proxy =
        [client.connection remoteObjectProxyWithErrorHandler:^(__unused NSError *error) {
            client.alive = NO;
            dispatch_semaphore_signal(completed);
        }];
    NSData *secretData = [NSData dataWithBytes:secret length:secret_len];
    NSData *requestData = [NSData dataWithBytes:request length:request_len];
    [proxy execute:requestData secret:secretData withReply:^(NSData *response) {
        result.len = response.length;
        result.ptr = result.len == 0 ? NULL : malloc(result.len);
        if (result.len != 0 && result.ptr == NULL) {
            result.status = 1;
        } else {
            [response getBytes:result.ptr length:result.len];
            result.status = 0;
        }
        dispatch_semaphore_signal(completed);
    }];
    dispatch_time_t deadline = dispatch_time(
        DISPATCH_TIME_NOW,
        (int64_t)(timeout_millis * NSEC_PER_MSEC)
    );
    if (dispatch_semaphore_wait(completed, deadline) != 0) {
        client.alive = NO;
        [client.connection invalidate];
        return failed;
    }
    return result;
}

void glaze_xpc_response_free(GlazeXpcResponse response) {
    free(response.ptr);
}

void glaze_xpc_client_invalidate(void *opaque_client) {
    if (!opaque_client) return;
    GlazeXpcClient *client = CFBridgingRelease(opaque_client);
    client.alive = NO;
    [client.connection invalidate];
}

void glaze_xpc_error_free(char *error) {
    free(error);
}
