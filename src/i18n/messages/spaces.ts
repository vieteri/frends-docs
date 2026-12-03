import { defineMessages } from "../define";

/** Client spaces (round 17): the header switcher, the mobile space choice and the /spaces management page. */
export const spaces = defineMessages(
  {
    switcherLabel: "Space",
    manage: "Manage spaces",
    menuLabel: "Spaces",
    switchLabel: "Switch to {name}",
    current: "Current",
    defaultTag: "Default",

    title: "Spaces",
    description:
      "Keep each client's documents, APIs and chats in its own space. Everything you see is scoped to the current space.",
    notReadyTitle: "Spaces aren't set up yet",
    notReadyBody: "Once they are, you can create a space for each client here.",

    createTitle: "New space",
    nameLabel: "Name",
    nameHint:
      "Up to 60 characters, unique among spaces. Creating a space switches to it.",
    namePlaceholder: "Client or project name",
    create: "Create",
    creating: "Creating…",

    listTitle: "Your spaces",
    noSpaces: "No spaces yet.",
    switch: "Switch",
    switching: "Switching…",
    rename: "Rename",
    renameLabel: "Rename {name}",
    renameInputLabel: "New name for {name}",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    remove: "Delete",
    removeLabel: "Delete {name}",
    removing: "Deleting…",
    confirmDelete: 'Delete "{name}"? This can\'t be undone.',
    genericError: "Something went wrong. Try again.",
  },
  {
    switcherLabel: "Tila",
    manage: "Hallitse tiloja",
    menuLabel: "Tilat",
    switchLabel: "Vaihda tilaan {name}",
    current: "Nykyinen",
    defaultTag: "Oletus",

    title: "Tilat",
    description:
      "Pidä kunkin asiakkaan dokumentit, API:t ja keskustelut omassa tilassaan. Kaikki näkyvä rajautuu nykyiseen tilaan.",
    notReadyTitle: "Tiloja ei ole vielä otettu käyttöön",
    notReadyBody:
      "Kun ne on otettu käyttöön, voit luoda tämän sivun kautta tilan kullekin asiakkaalle.",

    createTitle: "Uusi tila",
    nameLabel: "Nimi",
    nameHint:
      "Enintään 60 merkkiä, nimen on oltava yksilöllinen tilojen joukossa. Uuden tilan luominen vaihtaa siihen.",
    namePlaceholder: "Asiakkaan tai projektin nimi",
    create: "Luo",
    creating: "Luodaan…",

    listTitle: "Tilasi",
    noSpaces: "Tiloja ei ole vielä.",
    switch: "Vaihda",
    switching: "Vaihdetaan…",
    rename: "Nimeä uudelleen",
    renameLabel: "Nimeä uudelleen: {name}",
    renameInputLabel: "Uusi nimi tilalle {name}",
    save: "Tallenna",
    saving: "Tallennetaan…",
    cancel: "Peruuta",
    remove: "Poista",
    removeLabel: "Poista {name}",
    removing: "Poistetaan…",
    confirmDelete: 'Poistetaanko "{name}"? Tätä ei voi perua.',
    genericError: "Jokin meni pieleen. Yritä uudelleen.",
  },
);
