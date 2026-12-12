"""Copiază build-ul standalone al lui Next pentru server. pnpm lasă legături simbolice cu căi absolute de Windows:
ele nu se copiază, ci se scriu în links.txt, ca deploy.sh să le refacă pe server ca legături relative."""
import os, shutil, sys

src, dst = os.path.realpath(sys.argv[1]), os.path.abspath(sys.argv[2])
# pe Windows pnpm face joncțiuni, pe care os.path.islink nu le vede: o legătură e o cale care se rezolvă în alt loc
is_link = lambda p: os.path.islink(p) or os.path.normcase(os.path.realpath(p)) != os.path.normcase(p)
links = []
for root, dirs, files in os.walk(src):
    rel_root = os.path.relpath(root, src)
    for name in dirs + files:
        p = os.path.join(root, name)
        rel = os.path.normpath(os.path.join(rel_root, name))
        if is_link(p):
            target = os.path.realpath(p)
            if not target.startswith(src):
                sys.exit(f"legătură în afara build-ului: {rel} -> {target}")
            links.append((rel, os.path.relpath(target, os.path.dirname(p))))
        elif os.path.isfile(p):
            os.makedirs(os.path.join(dst, rel_root), exist_ok=True)
            shutil.copy2(p, os.path.join(dst, rel))
    dirs[:] = [d for d in dirs if not is_link(os.path.join(root, d))]
with open(os.path.join(dst, "links.txt"), "w", newline="\n") as f:
    for rel, target in links:
        f.write(f"{rel.replace(os.sep, '/')}\t{target.replace(os.sep, '/')}\n")
print(f"{len(links)} links")
