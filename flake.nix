{
  description = "Schmäh: translation workspace, and its CLI";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      forAllSystems = nixpkgs.lib.genAttrs [
        "aarch64-darwin"
        "x86_64-linux"
        "aarch64-linux"
      ];
    in
    {
      packages = forAllSystems (system: rec {
        schmaeh = nixpkgs.legacyPackages.${system}.callPackage ./cli/package.nix {
          version = self.shortRev or self.lastModifiedDate or "dev";
        };
        default = schmaeh;
      });
      formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.nixfmt-tree);
    };
}
