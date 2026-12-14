export const LANGS = { en: "English", fr: "Français", pcm: "Pidgin" };
const words = {
  fr: { Home: "Accueil", Explore: "Explorer", Sell: "Vendre", Chat: "Messages", Orders: "Commandes", Profile: "Profil", Settings: "Paramètres", "Change photo": "Changer la photo", Name: "Nom", Save: "Enregistrer", Saved: "Enregistré", Language: "Langue" },
  pcm: { Home: "House", Explore: "Find", Sell: "Sell", Chat: "Gist", Orders: "Orders", Profile: "Me", Settings: "Settings", "Change photo": "Change picture", Name: "Name", Save: "Save am", Saved: "E don save", Language: "Language" },
};
export const getLang = () => localStorage.getItem("flare-lang") || "en";
export const setLang = (l) => localStorage.setItem("flare-lang", l);
export const t = (s) => words[getLang()]?.[s] || s;
