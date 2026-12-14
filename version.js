// Show at the bottom of the page which version of the site this is: the date and id of the commit it
// was published from. The deploy workflow writes that into version.txt; a copy served from a
// checkout has no such file.
const response = await fetch(new URL("version.txt", import.meta.url));
const version = response.ok ? (await response.text()).trim() : "local copy";
const line = Object.assign(document.createElement("p"), { className: "version", textContent: "Version: " + version });
document.querySelector(".app").append(line);
