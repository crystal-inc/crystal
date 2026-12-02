#include <metal_stdlib>
using namespace metal;

vertex float4 camera_vertex(uint index [[vertex_id]]) {
    constexpr float2 corners[] = {float2(-1, -1), float2(3, -1), float2(-1, 3)};
    return float4(corners[index], 0, 1);
}

fragment half4 camera_fragment(
    float4 position [[position]],
    texture2d<half> pixels [[texture(0)]],
    constant float4 *transform [[buffer(0)]]
) {
    constexpr sampler sampling(coord::pixel, filter::linear, address::clamp_to_edge);
    float2 source = position.xy * transform[0].x + transform[0].yz;
    float2 size = float2(pixels.get_width(), pixels.get_height());
    if (any(source < 0) || any(source >= size)) {
        return half4(transform[1]);
    }
    return pixels.sample(sampling, source);
}
