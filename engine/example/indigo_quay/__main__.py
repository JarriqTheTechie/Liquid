"""Launch Indigo Quay in the Liquid engine."""
import argparse
import os
from .game import IndigoQuay

SIZES={"1080p":(1920,1080),"1440p":(2560,1440),"4k":(3840,2160)}


def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resolution",choices=SIZES,default="1080p")
    parser.add_argument("--quality",choices=("cinematic","performance"),default="cinematic")
    parser.add_argument("--backend",choices=("vulkan","direct3d12","metal"))
    parser.add_argument("--fullscreen",action="store_true")
    parser.add_argument("--mute",action="store_true")
    parser.add_argument("--watercolor",choices=("subtle","off"),default="subtle",
                        help="Apply the market's paper-and-pigment finish")
    options=parser.parse_args()
    if options.backend:os.environ["SDL_GPU_DRIVER"]=options.backend
    IndigoQuay(cinematic=options.quality=="cinematic",mute=options.mute,watercolor=options.watercolor=="subtle").run(
        size=SIZES[options.resolution],fullscreen=options.fullscreen)


if __name__=="__main__":
    main()

