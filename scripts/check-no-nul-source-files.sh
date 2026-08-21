#!/usr/bin/env bash
set -euo pipefail

# Do not replace this with the repository's `grep` wrapper: it uses `-I`, so a
# NUL-bearing file is classified as binary and silently skipped by the detector.
source_patterns=(
  '*.c' '*.cc' '*.cpp' '*.cxx' '*.h' '*.hpp' '*.m' '*.mm'
  '*.js' '*.jsx' '*.mjs' '*.cjs' '*.ts' '*.tsx'
  '*.rs' '*.css' '*.html' '*.sh'
)

git ls-files -z -- "${source_patterns[@]}" | perl -0 -e '
  use strict;
  use warnings;

  my $failed = 0;
  while (defined(my $path = <STDIN>)) {
    $path =~ s/\0\z//;
    next if $path eq q{};

    my $file;
    if (!open($file, q{<:raw}, $path)) {
      print STDERR "$path: cannot read tracked source file: $!\n";
      $failed = 1;
      next;
    }

    local $/;
    my $contents = <$file>;
    if (index($contents, "\0") >= 0) {
      print STDERR "$path: contains a NUL byte\n";
      $failed = 1;
    }
  }

  exit $failed;
'
