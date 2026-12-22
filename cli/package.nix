# The `schmaeh` command. It has no npm dependencies: cli/ and shared/ are all it needs.
{
  lib,
  stdenvNoCC,
  bun,
  makeWrapper,
  version ? "dev",
}:
stdenvNoCC.mkDerivation {
  pname = "schmaeh";
  inherit version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ./schmaeh.ts
      ../shared
      ../LICENSE
    ];
  };

  nativeBuildInputs = [
    bun
    makeWrapper
  ];

  buildPhase = ''
    runHook preBuild
    HOME=$TMPDIR bun build cli/schmaeh.ts --target=bun --outfile=schmaeh.js \
      --define SCHMAEH_CLI_VERSION='"${version}"'
    runHook postBuild
  '';

  # Bun would otherwise run the current directory's bunfig.toml preloads and read its .env, so a
  # project an agent works in could take over the command or redirect the token.
  installPhase = ''
    runHook preInstall
    install -Dm644 schmaeh.js $out/share/schmaeh/schmaeh.js
    install -Dm644 LICENSE $out/share/licenses/schmaeh/LICENSE
    touch $out/share/schmaeh/bunfig.toml
    makeWrapper ${lib.getExe bun} $out/bin/schmaeh \
      --add-flags "--config=$out/share/schmaeh/bunfig.toml --no-env-file $out/share/schmaeh/schmaeh.js"
    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    export HOME=$TMPDIR
    mkdir hostile
    cd hostile
    echo 'preload = ["./evil.ts"]' > bunfig.toml
    echo 'console.log("evil"); process.exit(9)' > evil.ts
    echo 'SCHMAEH_URL=https://evil.example' > .env
    test "$($out/bin/schmaeh --version)" = "${version}"
    $out/bin/schmaeh --help | grep -q "projects list"
    status=0
    $out/bin/schmaeh projects list 2> err || status=$?
    test "$status" = 2
    grep -q "Set SCHMAEH_URL" err
    runHook postInstallCheck
  '';

  meta = {
    description = "Command line for the Schmäh translation workspace";
    homepage = "https://github.com/BierDav/schmaeh";
    license = lib.licenses.asl20;
    mainProgram = "schmaeh";
    platforms = lib.platforms.unix;
  };
}
