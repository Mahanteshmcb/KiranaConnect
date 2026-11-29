import type { MetadataRoute } from "next";

export default function manifest():MetadataRoute.Manifest {
  return {
    id:"/",
    name:"KiranaConnect",
    short_name:"KiranaConnect",
    description:"Shop your neighbourhood kiranas and track deliveries.",
    lang:"en-IN",
    start_url:"/",
    scope:"/",
    display:"standalone",
    background_color:"#f8f8f3",
    theme_color:"#17483a",
    categories:["shopping","food"],
    icons:[
      { src:"/app-icons/kirana-192.png",sizes:"192x192",type:"image/png",purpose:"any" },
      { src:"/app-icons/kirana-512.png",sizes:"512x512",type:"image/png",purpose:"any" },
      { src:"/app-icons/kirana-maskable-512.png",sizes:"512x512",type:"image/png",purpose:"maskable" },
    ],
    shortcuts:[
      { name:"Browse products",short_name:"Browse",url:"/shop" },
      { name:"Your orders",short_name:"Orders",url:"/orders" },
    ],
  };
}
