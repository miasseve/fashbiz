"use client";
import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useRouter } from "next/navigation";
import { removeProductFromCart } from "@/features/cartSlice";
import BuyNow from "./BuyNow";
import Link from "next/link";
import { Button } from "@heroui/button";
import { ArrowLeft } from "lucide-react";
import { getProductfromCart } from "@/actions/productActions";
import { removeProductfromCart } from "@/actions/productActions";
import { demomodeexits } from "@/actions/accountAction";
import { thumbUrl, THUMB } from "@/lib/photoThumb";

const CartItems = ({ storeUser }) => {
  const products = useSelector((state) => state.cart.products);
  const productTotal = useSelector((state) => state.cart.total);
  const [cartProducts, setCartProducts] = useState([]);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const router = useRouter();
  const dispatch = useDispatch();
  
  const demomode = async() =>{
    const demoMode = await demomodeexits(storeUser?._id);
    if(demoMode.status == 200 && demoMode.exists == true){
      setIsDemoMode(true);
      return true;
    }
    return false;
  }
  
  useEffect(()=>{
    demomode();
  },[])

  // useEffect(() => {
  //   const groupedProducts = products.reduce((acc, product) => {
  //     const { consignorName, price, consignorAccount } = product;
  //     const key = consignorName || "Store Owner";

  //     if (!acc[key]) {
  //       acc[key] = {
  //         products: [],
  //         total: 0,
  //         consignorAccount: consignorName ? consignorAccount : "",
  //       };
  //     }

  //     acc[key].products.push(product);
  //     acc[key].total += price;

  //     return acc;
  //   }, {});
  //   setCartProducts(groupedProducts);
  // }, [productTotal]);

  useEffect(() => {
    const fetchCartProducts = async () => {
      try {
        const response = await getProductfromCart();
        const data = response.data;

        if (!data || !Array.isArray(data.items)) {
          console.warn("No items found in cart");
          setCartProducts({});
          return;
        }

        const grouped = data.items.reduce((acc, item) => {
          const productId = item?.productId;
          if (!productId) return acc;
          const consignorName = item?.consignorId?.name || "Store Owner";
          const consignorAccount = item?.consignorId?.account || "";
          const product = {
            _id: item?.productId?._id,
            title: item?.productId?.title,
            images: item?.productId?.images || [],
            price: item?.price,
            consignorName,
            consignorAccount,
          };

          if (!acc[consignorName]) {
            acc[consignorName] = {
              products: [],
              total: 0,
              consignorAccount,
            };
          }

          acc[consignorName].products.push(product);
          acc[consignorName].total += product.price;

          return acc;
        }, {});

        setCartProducts(grouped);

        const total = Object.values(grouped).reduce(
          (sum, c) => sum + c.total,
          0
        );
      } catch (error) {
        console.error("Error fetching cart:", error);
      }
    };

    fetchCartProducts();
  }, []);

  const handleRemove = async (product) => {
    try {
      // await axios.delete(`/api/cart/${product._id}`);
      const res = await removeProductfromCart(product._id);
      dispatch(removeProductFromCart(product));
      setCartProducts((prev) => {
        const updatedCart = { ...prev };
        const { products: consignorProducts } =
          updatedCart[product?.consignorName || "Store Owner"];
        if (consignorProducts) {
          const filteredProducts = consignorProducts.filter(
            (item) => item._id !== product._id
          );
          if (filteredProducts.length === 0) {
            delete updatedCart[product?.consignorName || "Store Owner"];
          } else {
            updatedCart[product?.consignorName || "Store Owner"].products =
              filteredProducts;
          }
          return updatedCart;
        }
      });
    } catch (error) {}
  };

  // Calculate grand total for all consignors
  const grandTotal = Object.values(cartProducts).reduce(
    (total, consignor) => total + consignor.total,
    0
  );

  return (
    <div className="bg-fash-gradient mx-auto p-4 max-w-[100%] min-h-screen">
      <div className="bg-white rounded-lg p-4 sm:p-10 sm:max-w-[80%] m-auto">
        <div className="mb-4">
          <Button
            onPress={() => router.push("/dashboard/store")}
            variant="light"
            className="flex items-center gap-2 text-gray-700 hover:text-black"
          >
            <ArrowLeft className="w-5 h-5" />
            Back to Store
          </Button>
        </div>
        <h2 className="text-[30px] font-semibold mb-4 text-center">
          Shopping Cart
        </h2>

        {Object.keys(cartProducts).length > 0 ? (
          <>
            {Object.keys(cartProducts).map((consignorName) => {
              const { products: consignorProducts, total } =
                cartProducts[consignorName];

              return (
                <div key={consignorName} className="mb-6">
                  <h3 className="text-2xl font-semibold mb-2">
                    Seller: {consignorName}
                  </h3>

                  <ul>
                    {consignorProducts.map((product, index) => (
                      <li
                        key={index}
                        className="flex items-center border border-gray-300 p-4 mb-4 rounded-lg bg-[#f4f4f4] items-center justify-between"
                      >
                        <div className="flex-shrink-0 mr-4 flex items-center w-[50%] sm:w-[30%]">
                          <img
                            src={thumbUrl(product.images[0].url, THUMB.row)}
                            alt={product.title}
                            loading="lazy"
                            className="w-[40px] sm:w-[70px] h-[40px] sm:h-[70px] rounded-md"
                          />
                          <h3 className="text-[1.5rem] mb-2 ml-4">
                            {product.title}
                          </h3>
                        </div>

                        <span className="w-[30%]">€{product.price}</span>

                        <div className="sm:mt-4">
                          <Button
                            onPress={() => handleRemove(product)}
                            className="danger-btn"
                          >
                            Remove
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="text-right">
                    <p className="text-lg font-semibold">Subtotal: €{total}</p>
                  </div>
                </div>
              );
            })}

            {/* Single payment section at the bottom */}
            <div className="mt-8 pt-6 border-t-2 border-gray-200">
              <div className="text-center mb-6">
                <p className="text-3xl font-bold text-gray-800">
                  Grand Total: €{grandTotal}
                </p>
              </div>
              {!isDemoMode && (
              <BuyNow
                storeUser={storeUser}
                allConsignorProducts={cartProducts}
                grandTotal={grandTotal}
              />)}
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col items-center justify-center">
              <p className="text-gray-600 text-center mb-4">
                Your cart is empty.
              </p>
              <Link href="/dashboard/store">
                <Button
                  color="primary"
                  className="bg-[#0c0907] text-white py-6 px-6 rounded-lg text-lg"
                >
                  Go to Dashboard
                </Button>
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CartItems;
