#include <metal_stdlib>
using namespace metal;

struct BlurParams {
    uint width;
    uint height;
    uint cell_width;
    uint cell_height;
    uint count;
    uint horizontal;
};

// Decal bilinear sampling relative to this effect's cell, not the entire
// atlas. Clamp only the hardware sample and multiply the missing edge coverage;
// clamping the requested coordinate itself would replicate colored borders.
half4 sample_cell(texture2d<half, access::sample> source, float2 point,
                  float2 origin, float2 size) {
    float2 local = point - origin;
    float2 coverage = saturate(local + 0.5) * saturate(size + 0.5 - local);
    constexpr sampler linear_sampler(coord::pixel, address::clamp_to_edge, filter::linear);
    float2 clamped = origin + clamp(local, float2(0.5), size - 0.5);
    return source.sample(linear_sampler, clamped) * half(coverage.x * coverage.y);
}

kernel void cell_blur(
    texture2d<half, access::sample> source [[texture(0)]],
    texture2d<half, access::write> destination [[texture(1)]],
    constant BlurParams& params [[buffer(0)]],
    constant float2* taps [[buffer(1)]],
    uint2 gid [[thread_position_in_grid]]) {
    if (gid.x >= params.width || gid.y >= params.height) {
        return;
    }
    uint2 local = uint2(gid.x % params.cell_width, gid.y % params.cell_height);
    float2 cell_origin = float2(gid - local);
    float2 cell_size = float2(params.cell_width, params.cell_height);
    float4 sum = float4(0.0f);
    float2 direction = params.horizontal != 0 ? float2(1.0, 0.0) : float2(0.0, 1.0);
    float2 center = float2(gid) + 0.5;
    for (uint tap_index = 0; tap_index < params.count; ++tap_index) {
        float2 tap = taps[tap_index];
        sum += tap.y * float4(sample_cell(source, center + tap.x * direction, cell_origin, cell_size));
    }
    destination.write(half4(sum), gid);
}

struct ResampleParams {
    uint source_cell_width;
    uint source_cell_height;
    uint destination_cell_width;
    uint destination_cell_height;
    uint destination_width;
    uint destination_height;
    float2 source_pixel_scale;
};

void resample_cell(
    texture2d<half, access::sample> source,
    texture2d<half, access::write> destination,
    constant ResampleParams& params,
    uint2 gid,
    float2 offset) {
    if (gid.x >= params.destination_width || gid.y >= params.destination_height) {
        return;
    }
    uint2 cell = uint2(
        gid.x / params.destination_cell_width,
        gid.y / params.destination_cell_height
    );
    uint2 local = uint2(
        gid.x % params.destination_cell_width,
        gid.y % params.destination_cell_height
    );
    float2 source_origin = float2(
        cell.x * params.source_cell_width,
        cell.y * params.source_cell_height
    );
    float2 source_position = source_origin + (float2(local) + 0.5) * params.source_pixel_scale + offset;
    destination.write(sample_cell(source, source_position, source_origin,
        float2(params.source_cell_width, params.source_cell_height)), gid);
}

kernel void cell_resample(
    texture2d<half, access::sample> source [[texture(0)]],
    texture2d<half, access::write> destination [[texture(1)]],
    constant ResampleParams& params [[buffer(0)]],
    constant float2* offsets [[buffer(1)]],
    uint2 gid [[thread_position_in_grid]]) {
    if (gid.x >= params.destination_width || gid.y >= params.destination_height) {
        return;
    }
    uint2 cell = uint2(
        gid.x / params.destination_cell_width,
        gid.y / params.destination_cell_height
    );
    uint index = cell.y * (params.destination_width / params.destination_cell_width) + cell.x;
    resample_cell(source, destination, params, gid, offsets[index]);
}
