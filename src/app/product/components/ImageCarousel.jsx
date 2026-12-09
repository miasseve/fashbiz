"use client";

import { Carousel } from "react-responsive-carousel";
import "react-responsive-carousel/lib/styles/carousel.min.css";
// Public product page: the carousel renders every image at once, so without
// this it downloads every original at full size on first paint.
import { thumbUrl, THUMB } from "@/lib/photoThumb";

const ImageCarousel = ({ images }) => {
  return (
    <div className="w-full max-w-full max-h-full">
      <Carousel
        showThumbs={true}
        infiniteLoop
        autoPlay
        showArrows={false}
        className="h-full"
      >
        {images.map((image, index) => (
          <div key={index} className="w-full h-[510px]">
            <img
              src={thumbUrl(image.url, THUMB.detail)}
              className="object-contain w-full h-full"
              alt={`Product image ${index + 1}`}
            />
          </div>
        ))}
      </Carousel>

      <style jsx>{`
        /* Thumbnails container styling */
        .carousel .carousel-thumb {
          display: flex !important;
          justify-content: center;
          overflow-x: auto;
          gap: 8px;
          padding: 8px 0;
        }
        /* Thumbnail images */
        .carousel .carousel-thumb img {
          max-height: 50px;
          height: 100%;
          object-fit: contain;
          cursor: pointer;
          border: 2px solid transparent;
          border-radius: 4px;
          transition: border-color 0.3s ease;
        }
        /* Highlight selected thumbnail */
        .carousel .carousel-thumb .selected img {
          border-color: #ef4444; /* Tailwind red-500 */
        }
        /* "X of Y" image counter badge — bigger and easier to see */
        .carousel .carousel-status {
          font-size: 15px;
          font-weight: 700;
          padding: 4px 10px;
          border-radius: 999px;
          background: rgba(42, 40, 37, 0.7);
        }
      `}</style>
    </div>
  );
};

export default ImageCarousel;
