/** Runs before the first paint: direction for Arabic users, and the page stays hidden until the Arabic texts are there (3 s at most). */
export const LANGUAGE_BOOT_SCRIPT = `try{if(localStorage.getItem('language')==='ar'){var h=document.documentElement;h.lang='ar';h.dir='rtl';h.setAttribute('data-lang-wait','');setTimeout(function(){h.removeAttribute('data-lang-wait')},3000)}}catch(e){}`;
