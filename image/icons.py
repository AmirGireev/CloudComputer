# Puts the pictures for folders and files together as one icon set.
import os
import shutil
import sys

SOURCE, TARGET = "/usr/share/icons", sys.argv[1]
parts = []


def section(name, size, context, rest):
    parts.append(f"[{name}]\nSize={size}\nContext={context}\n{rest}\n")


for size in (16, 24, 32, 48, 256):
    shutil.copytree(f"{SOURCE}/Yaru/{size}x{size}/mimetypes", f"{TARGET}/{size}/mimetypes")
    section(f"{size}/mimetypes", size, "MimeTypes", "Type=Threshold" if size < 48 else "Type=Scalable\nMinSize=40\nMaxSize=48" if size == 48 else "Type=Scalable\nMinSize=49\nMaxSize=512")
shutil.copytree(f"{SOURCE}/Adwaita/scalable/places", f"{TARGET}/scalable/places")
section("scalable/places", 128, "Places", "Type=Scalable\nMinSize=8\nMaxSize=512")
names = ",".join(part[1:part.index("]")] for part in parts)
with open(os.path.join(TARGET, "index.theme"), "w") as out:
    out.write(f"[Icon Theme]\nName=CloudPC\nComment=Files from Yaru, folders from Adwaita, programs from Numix Circle\nInherits=Numix-Circle-Light\nDirectories={names}\n\n" + "\n".join(parts))
