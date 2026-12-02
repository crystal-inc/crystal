#include <metal_stdlib>
using namespace metal;

vertex float4 camera_vertex(uint index [[vertex_id]]) {
    constexpr float2 corners[] = {float2(-1, -1), float2(3, -1), float2(-1, 3)};
    return float4(corners[index], 0, 1);
}

struct CameraUniforms {
    float4 projection;
    float4 background;
    float4 grid_color;
    float4 dots;
    float4 pixels;
    float4 opacity;
};

float2 lattice_distance(float2 position, float4 grid) {
    float2 cell = (position - grid.yz) / grid.x;
    return abs(cell - round(cell)) * grid.x;
}

half4 exposed_background(float2 position, constant CameraUniforms &camera) {
    float4 color = camera.background;
    if (camera.opacity.x > 0) {
        float distance = length(lattice_distance(position, camera.dots));
        float coverage = clamp(camera.dots.w + 0.5 - distance, 0., 1.);
        color = mix(color, camera.grid_color, coverage * camera.opacity.x);
    }
    if (camera.opacity.y > 0) {
        float2 distance = lattice_distance(position, camera.pixels);
        float2 uncovered = 1. - select(float2(0), float2(camera.opacity.y), distance <= camera.pixels.w);
        color = mix(color, camera.grid_color, 1. - uncovered.x * uncovered.y);
    }
    return half4(color);
}

fragment half4 camera_fragment(
    float4 position [[position]],
    texture2d<half> pixels [[texture(0)]],
    constant CameraUniforms &camera [[buffer(0)]]
) {
    constexpr sampler sampling(coord::pixel, filter::linear, address::clamp_to_edge);
    float2 source = position.xy * camera.projection.x + camera.projection.yz;
    float2 size = float2(pixels.get_width(), pixels.get_height());
    if (any(source < 0) || any(source >= size)) {
        return exposed_background(position.xy, camera);
    }
    return pixels.sample(sampling, source);
}
