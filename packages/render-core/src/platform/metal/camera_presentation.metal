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
    float4 opacity;
    float4 rim;
    float4 overview;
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
    return half4(color);
}

// The scene alone: where it is not opaque the page of this camera shows through.
bool holds(texture2d<half> picture, float4 at, float2 position, float2 size, thread half4 &scene) {
    float2 uv = (position * at.x + at.yz) / size;
    if (at.w <= 0 || any(uv < 0) || any(uv >= 1)) return false;
    constexpr sampler linear_uv(coord::normalized, filter::linear);
    scene = picture.sample(linear_uv, uv);
    return true;
}

fragment half4 camera_fragment(
    float4 position [[position]],
    texture2d<half> pixels [[texture(0)]],
    texture2d<half> rim [[texture(1)]],
    texture2d<half> overview [[texture(2)]],
    constant CameraUniforms &camera [[buffer(0)]]
) {
    constexpr sampler sampling(coord::pixel, filter::linear, address::clamp_to_edge);
    float2 source = position.xy * camera.projection.x + camera.projection.yz;
    float2 size = float2(pixels.get_width(), pixels.get_height());
    if (any(source < 0) || any(source >= size)) {
        half4 scene;
        if (holds(rim, camera.rim, position.xy, size, scene)
            || holds(overview, camera.overview, position.xy, size, scene)) {
            if (scene.a == 1.h) return scene;
            return scene + (1.h - scene.a) * exposed_background(position.xy, camera);
        }
        return exposed_background(position.xy, camera);
    }
    return pixels.sample(sampling, source);
}
