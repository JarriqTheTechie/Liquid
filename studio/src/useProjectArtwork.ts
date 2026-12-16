import {useEffect, type Dispatch, type SetStateAction} from "react";
import {errorText, invoke, type Project} from "./data";

type Artwork = Pick<Project, "assets" | "assetURLs">;

/** Update the artwork catalog independently of the user's open scene or campaign draft. */
export function useProjectArtwork<T extends Project | null>(
  projectPath: string | undefined,
  setProject: Dispatch<SetStateAction<T>>,
  notify: (message: string) => void,
) {
  useEffect(() => {
    if (!projectPath) return;
    let current = true;
    let latest = 0;
    let pending: number | undefined;
    async function refresh() {
      const request = ++latest;
      try {
        const {assets, assetURLs} = await invoke<Artwork>("projectArtwork", {projectPath});
        if (!current || request !== latest) return;
        setProject(project => {
          if (!project || project.path !== projectPath) return project;
          if (assets.length === project.assets.length &&
              assets.every((file, i) => file === project.assets[i] && assetURLs[file] === project.assetURLs[file]))
            return project;
          return {...project, assets, assetURLs};
        });
      } catch (error) {
        if (current && request === latest) notify(errorText(error));
      }
    }
    const unsubscribe = window.studio?.onProjectArtworkChanged?.(event => {
      if (event.projectPath === projectPath) {
        window.clearTimeout(pending);
        pending=window.setTimeout(refresh,120);
      }
    });
    void refresh();
    return () => {
      current = false;
      window.clearTimeout(pending);
      unsubscribe?.();
    };
  }, [projectPath, setProject, notify]);
}
