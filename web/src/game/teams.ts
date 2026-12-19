export interface Team {
  id: number;
  name: string;
  emoji: string;
  color: string; // ana renk
  glow: string; // açık ton (yazı, parıltı)
  rgb: [number, number, number];
  slogan: string;
}

// Sıra sabit: kontratta takım 0..3 bu sırayla
export const TEAMS: Team[] = [
  { id: 0, name: "Pastırma", emoji: "🥩", color: "#e0464e", glow: "#ff8a8f", rgb: [224, 70, 78], slogan: "Çemeni sür, sınırı geç" },
  { id: 1, name: "Mantı", emoji: "🥟", color: "#f2b632", glow: "#ffd877", rgb: [242, 182, 50], slogan: "Kırk tanesi bir kaşığa" },
  { id: 2, name: "Erciyes", emoji: "🏔️", color: "#3d9df2", glow: "#8cc8ff", rgb: [61, 157, 242], slogan: "Zirveden bakarız" },
  { id: 3, name: "Yağlama", emoji: "🫓", color: "#38c98a", glow: "#82f0bf", rgb: [56, 201, 138], slogan: "Kat kat yayılırız" },
];
