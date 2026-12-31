# actool flattens the default appearance into the compatibility ICNS.
# Use each layer's own dark fill and leave shared artwork untouched.
walk(
  if type == "object" and has("fill-specializations") then
    .["fill-specializations"] |= (
      map(select(.appearance == "dark"))[0] as $dark
      | if $dark then map(if .appearance == null then .value = $dark.value else . end)
        else . end
    )
  else . end
)
