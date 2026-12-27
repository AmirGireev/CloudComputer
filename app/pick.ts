// Chooses which programs are heard: no calls, not Cloud-PC itself and nothing twice.
export interface Program {
  parent: number;
  name: string;
}

const CALLS = /^(discord|discordptb|discordcanary|vesktop|ms-teams|teams|zoom|skype|slack|whatsapp|whatsapp\.root|telegram|signal|element|webex|webexhost|ciscocollabhost|ts3client_win64|ts3client_win32|teamspeak|mumble|guilded|viber|facetime|messenger|steamwebhelper)\.exe$/;
const INSIDE = "msedgewebview2.exe";

export function pickSounds(known: Map<number, Program>, sounding: Set<number>, self: number) {
  const above = (id: number) => {
    const list: number[] = [];
    for (let next = known.get(id)?.parent; next && known.has(next) && next !== id && !list.includes(next); next = known.get(next)!.parent) list.push(next);
    return list;
  };
  const silent = (id: number) => {
    const line = [id, ...above(id)];
    return line.includes(self) || CALLS.test(known.get(line.find((next) => known.get(next)?.name !== INSIDE) ?? id)?.name ?? "");
  };
  const quiet = new Set([...known.keys()].filter(silent).flatMap(above));
  const heard = [...sounding].filter((id) => known.has(id) && !silent(id) && !quiet.has(id));
  return heard.filter((id) => !above(id).some((next) => heard.includes(next)));
}
