import { defineMessages } from "../define";

/**
 * Refusals thrown by the server with a code (convex/lib/userError.ts). Keys are the codes; the English
 * text matches the server's fallback `message`. useErrorMessage and the move result translate through here.
 */
export const serverErrors = defineMessages(
  {
    spacesMigrating: "Spaces are being set up. Try again in a minute.",
    spacesNotSetUp: "Spaces are not set up yet.",
    spaceGone: "That space no longer exists.",
    spaceSame: "Pick another space to move to.",
    moveTooMany: "Move at most {max} documents at a time.",
    specNotFound: "Spec not found",
    spaceNameEmpty: "Give the space a name.",
    spaceNameTooLong: "A space name is at most {max} characters.",
    spaceNameTaken: 'A space named "{name}" already exists.',
    defaultUndeletable: "The Default space can't be deleted.",
    spaceNotEmpty_documents: '"{space}" isn\'t empty. Move or delete its documents first.',
    spaceNotEmpty_specs: '"{space}" isn\'t empty. Move or delete its APIs first.',
    spaceNotEmpty_chats: '"{space}" isn\'t empty. Move or delete its chats first.',
    spaceNotEmpty_questions: '"{space}" isn\'t empty. Move or delete its questions first.',
    spaceNotEmpty_generations: '"{space}" isn\'t empty. Move or delete its generated documents first.',
    spaceNotEmpty_importJobs: '"{space}" isn\'t empty. Move or delete its imports first.',
    spaceNotEmpty_drafts: '"{space}" isn\'t empty. Move or delete its drafts first.',
    spaceDraining: 'Items are still moving out of "{space}". Try again in a minute.',
    notInSpace: "not in this space",
    docNameTaken: 'A document named "{name}" already exists in {space}.',
  },
  {
    spacesMigrating: "Tiloja otetaan käyttöön. Yritä hetken päästä uudelleen.",
    spacesNotSetUp: "Tiloja ei ole vielä otettu käyttöön.",
    spaceGone: "Tilaa ei ole enää olemassa.",
    spaceSame: "Valitse toinen tila, johon siirretään.",
    moveTooMany: "Siirrä enintään {max} dokumenttia kerralla.",
    specNotFound: "Rajapintaa ei löytynyt",
    spaceNameEmpty: "Anna tilalle nimi.",
    spaceNameTooLong: "Tilan nimessä voi olla enintään {max} merkkiä.",
    spaceNameTaken: "Tila nimeltä ”{name}” on jo olemassa.",
    defaultUndeletable: "Oletustilaa ei voi poistaa.",
    spaceNotEmpty_documents: "”{space}” ei ole tyhjä. Siirrä tai poista sen dokumentit ensin.",
    spaceNotEmpty_specs: "”{space}” ei ole tyhjä. Siirrä tai poista sen rajapinnat ensin.",
    spaceNotEmpty_chats: "”{space}” ei ole tyhjä. Poista sen keskustelut ensin.",
    spaceNotEmpty_questions: "”{space}” ei ole tyhjä. Poista sen kysymykset ensin.",
    spaceNotEmpty_generations: "”{space}” ei ole tyhjä. Poista sen generoinnit ensin.",
    spaceNotEmpty_importJobs: "”{space}” ei ole tyhjä. Poista sen tuonnit ensin.",
    spaceNotEmpty_drafts: "”{space}” ei ole tyhjä. Siirrä tai poista sen luonnokset ensin.",
    spaceDraining: "Kohteita siirretään vielä pois tilasta ”{space}”. Yritä hetken päästä uudelleen.",
    notInSpace: "ei tässä tilassa",
    docNameTaken: "Tilassa {space} on jo dokumentti nimeltä ”{name}”.",
  },
);
