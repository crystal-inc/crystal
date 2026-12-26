//! The Gaussian integral every analytic shadow shader is built on.

/// `normal_cdf(x)`: the part of a unit Gaussian left of `x`.
pub(super) const GAUSSIAN_CDF_SKSL: &str = r#"
float erf_polynomial(float a) {
    float t = 1.0 / (1.0 + 0.3275911 * a);
    return (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t
        - 0.284496736) * t + 0.254829592) * t);
}

float normal_cdf(float x) {
    float a = abs(x) * 0.70710678118;
    float sign_x = x < 0.0 ? -1.0 : 1.0;
    return 0.5 * (1.0 + sign_x * (1.0 - erf_polynomial(a) * exp(-0.5 * x * x)));
}
"#;
