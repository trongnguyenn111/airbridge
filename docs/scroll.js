(()=>{const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const header=document.querySelector('.site-header,.topbar');
const hero=document.querySelector('.hero-card,.hero');
addEventListener('scroll',()=>{const y=scrollY;
 if(header)header.classList.toggle('shrunk',y>120);
 if(hero&&!reduced){const p=Math.min(y/520,1);hero.style.transform=`scale(${1-p*.07})`;hero.style.opacity=String(1-p*.25)}
},{passive:true});
const io=new IntersectionObserver(es=>es.forEach(e=>{if(!e.isIntersecting)return;e.target.classList.add('in');
 e.target.querySelectorAll?.('[data-count]').forEach(count);if(e.target.dataset.count)count(e.target);io.unobserve(e.target)}),{threshold:.18});
document.querySelectorAll('.blur-in,.mask-reveal,.count-box').forEach(el=>io.observe(el));
function count(el){const end=+el.dataset.count;if(reduced){el.textContent=end;return}
 const t0=performance.now();const tick=t=>{const p=Math.min((t-t0)/1400,1);el.textContent=Math.round(end*(1-Math.pow(1-p,3)));if(p<1)requestAnimationFrame(tick)};requestAnimationFrame(tick)}
if(!reduced)document.querySelectorAll('.tilt-gallery figure').forEach(f=>{
 f.addEventListener('pointermove',e=>{const r=f.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;
  f.style.transform=`rotateY(${x*10}deg) rotateX(${-y*10}deg)`});
 f.addEventListener('pointerleave',()=>f.style.transform='')});
})();
